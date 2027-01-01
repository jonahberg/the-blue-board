import com.solacesystems.jcsmp.JCSMPErrorResponseException;
import com.solacesystems.jcsmp.JCSMPLoginFailureException;
import static com.solacesystems.jcsmp.JCSMPErrorResponseSubcodeEx.*;
import com.solacesystems.jms.SolConnectionFactory;
import com.solacesystems.jms.SolJmsUtility;
import com.solacesystems.jms.message.SolBytesMessage;
import com.solacesystems.jms.message.SolTextMessage;
import static com.solacesystems.jms.SupportedProperty.*;
import java.io.*;
import java.net.*;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.time.*;
import java.util.*;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import javax.jms.BytesMessage;
import javax.jms.Connection;
import javax.jms.JMSException;
import javax.jms.Message;
import javax.jms.Session;
import javax.jms.TextMessage;
import javax.naming.Context;
import javax.naming.InitialContext;

// Run with a Java 21 JDK and the verified JumpStart classpath. No web or DB credentials.
class Receiver {
    static final int LIMIT = 2 * 1024 * 1024;
    static final int SECONDS = 300;
    static final byte[] DROP = new byte[0];
    static final PrintStream info = System.err;
    static String stage = "checking settings";

    record Settings(String url, String user, String queue, String factory) {
        Settings {
            // JNDI parses a trailing slash as part of the port.
            url = url.replaceFirst("/$", "");
            if (!url.matches("tcps://ems[0-9]+\\.swim\\.faa\\.gov:55443")
                || !user.matches("[A-Za-z0-9._+-]{1,200}") || !factory.equals(user + ".CF")
                || !queue.startsWith(user + ".TFMS.") || !queue.endsWith(".OUT")
                || !queue.matches("[A-Za-z0-9._+-]{1,255}")) throw new IllegalArgumentException();
        }

        static Settings load(Path file) throws IOException {
            Properties p = new Properties();
            try (Reader reader = Files.newBufferedReader(file)) { p.load(reader); }
            if (!p.stringPropertyNames().equals(Set.of("url", "user", "queue", "factory")))
                throw new IllegalArgumentException();
            return new Settings(p.getProperty("url"), p.getProperty("user"),
                                p.getProperty("queue"), p.getProperty("factory"));
        }
    }

    static Hashtable<String, Object> environment(Settings s, String password) {
        var env = new Hashtable<String, Object>();
        env.put(Context.INITIAL_CONTEXT_FACTORY, "com.solacesystems.jndi.SolJNDIInitialContextFactory");
        env.put(Context.PROVIDER_URL, s.url);
        env.put(Context.SECURITY_PRINCIPAL, s.user);
        env.put(Context.SECURITY_CREDENTIALS, password);
        env.put(SOLACE_JMS_VPN, "TFMS");
        env.put(SOLACE_JMS_SSL_TRUST_STORE, System.getProperty("java.home") + "/lib/security/cacerts");
        env.put(SOLACE_JMS_SSL_VALIDATE_CERTIFICATE, true);
        env.put(SOLACE_JMS_SSL_VALIDATE_CERTIFICATE_HOST, true);
        env.put(SOLACE_JMS_SSL_VALIDATE_CERTIFICATE_DATE, true);
        env.put(SOLACE_JMS_COMPRESSION_LEVEL, 1);
        env.put(SOLACE_JMS_JNDI_CONNECT_RETRIES, 0);
        env.put(SOLACE_JMS_JNDI_RECONNECT_RETRIES, 0);
        return env;
    }

    static void configure(SolConnectionFactory factory) {
        factory.setSSLValidateCertificate(true);
        factory.setSSLValidateCertificateHost(true);
        factory.setSSLValidateCertificateDate(true);
        factory.setCompressionLevel(1);
        factory.setConnectRetries(0);
        factory.setReconnectRetries(0);
    }

    static byte[] body(Message message) throws JMSException {
        if (message instanceof TextMessage text) {
            String xml = text.getText();
            if (xml == null || xml.length() > LIMIT) return DROP;
            byte[] bytes = xml.getBytes(StandardCharsets.UTF_8);
            return bytes.length <= LIMIT ? bytes : DROP;
        }
        if (!(message instanceof BytesMessage binary)) return DROP;
        long size = binary.getBodyLength();
        if (size <= 0 || size > LIMIT) return DROP;
        byte[] data = new byte[(int)size];
        int offset = binary.readBytes(data);
        if (offset <= 0) return DROP;
        if (offset < size) {
            byte[] chunk = new byte[Math.min(8192, data.length - offset)];
            while (offset < size) {
                int count = binary.readBytes(chunk, Math.min(chunk.length, data.length - offset));
                if (count <= 0) return DROP;
                System.arraycopy(chunk, 0, data, offset, count);
                offset += count;
            }
        }
        return data;
    }

    // A private pipe with explicit boundaries, including multiline XML. No JMS headers.
    static void send(DataOutputStream out, Message message, long now) throws Exception {
        byte[] bytes = body(message);
        out.writeLong(now);
        out.writeInt(bytes.length);
        out.write(bytes);
        out.flush();
    }

    // No credentials are needed to check the path to the broker. Verify both the
    // certificate chain and the DNS name before asking for any password.
    static void preflight(URI broker) throws IOException {
        stage = "checking DNS and outbound TCP 55443";
        String host = broker.getHost();
        int port = broker.getPort();
        try (Socket tcp = new Socket()) {
            tcp.connect(new InetSocketAddress(host, port), 10_000);
            stage = "verifying the broker certificate";
            var ssl = (SSLSocketFactory)SSLSocketFactory.getDefault();
            try (var tls = (SSLSocket)ssl.createSocket(tcp, host, port, true)) {
                tls.setSoTimeout(10_000);
                var parameters = tls.getSSLParameters();
                parameters.setEndpointIdentificationAlgorithm("HTTPS");
                tls.setSSLParameters(parameters);
                tls.startHandshake();
            }
        }
        info.println("Network and TLS checks passed. No sign-in attempted yet.");
    }

    // Never print exceptions. Solace messages can contain private connection details.
    static String diagnostic(Throwable error) {
        var seen = Collections.newSetFromMap(new IdentityHashMap<Throwable, Boolean>());
        var todo = new ArrayDeque<Throwable>();
        todo.add(error);
        String fallback = "UNCLASSIFIED";
        while (!todo.isEmpty() && seen.size() < 24) {
            Throwable e = todo.remove();
            if (!seen.add(e)) continue;
            if (e.getCause() != null) todo.add(e.getCause());
            if (e instanceof javax.naming.NamingException ne && ne.getRootCause() != null)
                todo.add(ne.getRootCause());
            if (e instanceof JMSException j && j.getLinkedException() != null)
                todo.add(j.getLinkedException());
            if (e instanceof JCSMPErrorResponseException response) {
                return switch (response.getSubcodeEx()) {
                    case LOGIN_FAILURE -> "LOGIN";
                    case MSG_VPN_NOT_ALLOWED, CLIENT_ACL_DENIED, UNAUTHORIZED -> "ACCESS";
                    case CLIENT_USERNAME_IS_SHUTDOWN -> "ACCOUNT_DISABLED";
                    case MSG_VPN_UNAVAILABLE, SERVICE_UNAVAILABLE -> "SERVICE_UNAVAILABLE";
                    case QUEUE_NOT_FOUND, QUEUE_SHUTDOWN -> "QUEUE";
                    case TOO_MANY_CLIENTS -> "CONNECTION_LIMIT";
                    default -> "BROKER_" + response.getResponseCode() + "_" + response.getSubcodeEx();
                };
            }
            if (e instanceof UnknownHostException) return "DNS";
            if (e instanceof ConnectException || e instanceof NoRouteToHostException) return "TCP";
            if (e instanceof SocketTimeoutException) return "TIMEOUT";
            if (e instanceof java.security.cert.CertificateException ||
                e instanceof java.security.cert.CertPathBuilderException ||
                e instanceof java.security.cert.CertPathValidatorException) return "CERTIFICATE";
            if (e instanceof javax.net.ssl.SSLException) fallback = "TLS";
            if (e instanceof javax.naming.NameNotFoundException) return "NAME_NOT_FOUND";
            if (e instanceof javax.naming.NoPermissionException) return "ACCESS";
            if (e instanceof javax.naming.AuthenticationException ||
                e instanceof JCSMPLoginFailureException || e instanceof javax.jms.JMSSecurityException)
                fallback = "LOGIN_OR_ACCESS";
            if (e instanceof javax.naming.NamingException && e.getMessage() != null &&
                e.getMessage().contains("failed - client username")) fallback = "LOGIN";
            if (e instanceof com.solacesystems.jcsmp.JCSMPTransportException &&
                fallback.equals("UNCLASSIFIED")) fallback = "TRANSPORT";
            if (e instanceof ClassCastException) return "OBJECT_TYPE";
        }
        return fallback;
    }

    static void receive(Settings s, DataOutputStream out) throws Exception {
        preflight(URI.create(s.url));
        stage = "preparing Terminal input";
        Console terminal = System.console();
        if (terminal == null) throw new IOException();
        // A key typed during the downloads can otherwise prefix the hidden password.
        char[] pending = terminal.readPassword("Press Return once to clear pending input. Wait to paste: ");
        if (pending == null) throw new IOException();
        Arrays.fill(pending, '\0');
        stage = "reading the connection password";
        char[] password = terminal.readPassword("SWIFT connection password (hidden): ");
        if (password == null || password.length == 0) throw new IOException();
        var env = environment(s, new String(password));
        Arrays.fill(password, '\0');
        stage = "initializing the JMS client";
        InitialContext context = new InitialContext(env);
        env.clear();
        try {
            stage = "authenticating and looking up the connection factory";
            var factory = (SolConnectionFactory)context.lookup(s.factory);
            info.println("Connection factory found.");
            stage = "configuring the JMS connection";
            configure(factory);
            stage = "looking up the TFMS queue";
            var queue = (javax.jms.Queue)context.lookup(s.queue);
            info.println("Queue found.");
            stage = "opening the compressed JMS connection";
            Connection connection = factory.createConnection();
            try {
                AtomicBoolean failed = new AtomicBoolean();
                connection.setExceptionListener(error -> failed.set(true));
                // This pilot samples a disposable stream. Acknowledgment does not imply durable storage.
                stage = "starting the queue consumer";
                var session = connection.createSession(false, Session.AUTO_ACKNOWLEDGE);
                var consumer = session.createConsumer(queue);
                connection.start();
                info.println("Connected. Sampling for five minutes. Ctrl+C stops early.");
                long start = System.nanoTime(), last = start;
                while (System.nanoTime() - start < TimeUnit.SECONDS.toNanos(SECONDS)) {
                    stage = "receiving messages";
                    Message message = consumer.receive(1000);
                    if (failed.get()) throw new IOException();
                    if (message == null) {
                        if (System.nanoTime() - last > TimeUnit.SECONDS.toNanos(30)) {
                            stage = "waiting for messages (30 seconds of silence)";
                            throw new IOException();
                        }
                        continue;
                    }
                    last = System.nanoTime();
                    stage = "passing deliveries to the local parser";
                    send(out, message, System.currentTimeMillis());
                }
            } finally { connection.close(); }
        } finally { context.close(); }
    }

    static void check(DataOutputStream out) throws Exception {
        stage = "testing the local JMS library";
        var wrapped = new javax.naming.NamingException("synthetic");
        wrapped.setRootCause(new com.solacesystems.jcsmp.JCSMPTransportException(
            "synthetic", new java.security.cert.CertPathBuilderException("synthetic")));
        var linked = new JMSException("synthetic");
        linked.setLinkedException(new javax.naming.AuthenticationException("synthetic"));
        if (!diagnostic(wrapped).equals("CERTIFICATE") || !diagnostic(linked).equals("LOGIN_OR_ACCESS")
            || !diagnostic(new UnknownHostException()).equals("DNS")
            || !diagnostic(new javax.naming.NameNotFoundException()).equals("NAME_NOT_FOUND"))
            throw new IllegalStateException();
        var sample = new Settings("tcps://ems0.swim.faa.gov:55443/", "example", "example.TFMS.sample.OUT", "example.CF");
        if (!sample.url.endsWith(":55443")) throw new IllegalStateException();
        // Parse the URL and connection properties locally. No JNDI lookup or network call.
        var env = environment(sample, "synthetic");
        env.put(Context.PROVIDER_URL, "tcps://127.0.0.1:55443");
        new InitialContext(env).close();
        var factory = SolJmsUtility.createConnectionFactory();
        configure(factory);
        if (factory.getCompressionLevel() != 1 || !factory.getSSLValidateCertificate()
            || !factory.getSSLValidateCertificateHost() || !factory.getSSLValidateCertificateDate())
            throw new IllegalStateException();
        var time = Instant.now();
        var text = new SolTextMessage();
        text.setText("""
            <tfmDataService><fltdOutput>
              <fltdMessage acid="UAL123" flightRef="1" depArpt="DEN" arrArpt="LAX" sourceTimeStamp="%s">
                <flightPlanInformation><routeOfFlight legacyFormat="DEN..LAX"/></flightPlanInformation>
              </fltdMessage>
            </fltdOutput></tfmDataService>
            """.formatted(time));
        send(out, text, time.toEpochMilli());
        var binary = new SolBytesMessage();
        binary.writeBytes("<tfmDataService><fiOutput><test/></fiOutput></tfmDataService>".getBytes(StandardCharsets.UTF_8));
        binary.reset();
        send(out, binary, time.toEpochMilli());
    }

    public static void main(String[] args) {
        // Keep third-party diagnostics out of the terminal. Only fixed status strings are printed.
        System.setOut(new PrintStream(OutputStream.nullOutputStream()));
        System.setErr(System.out);
        Process child = null;
        try {
            if (args.length != 3) throw new IllegalArgumentException();
            boolean test = args[2].equals("--check");
            Settings settings = test ? null : Settings.load(Path.of(args[2]));
            stage = "starting the local parser";
            child = new ProcessBuilder(args[0], args[1], test ? "--check" : "--sample")
                .redirectOutput(ProcessBuilder.Redirect.INHERIT)
                .redirectError(ProcessBuilder.Redirect.INHERIT).start();
            try (var out = new DataOutputStream(new BufferedOutputStream(child.getOutputStream()))) {
                if (test) check(out);
                else receive(settings, out);
                stage = "finishing the sample";
                out.writeLong(System.currentTimeMillis());
                out.writeInt(-1);
            }
            if (!child.waitFor(20, TimeUnit.SECONDS) || child.exitValue() != 0)
                throw new IOException();
        } catch (Exception | LinkageError error) {
            if (child != null) child.destroyForcibly();
            String code = diagnostic(error);
            info.println("TFMS [" + code + "] Stopped while " + stage + ". No complete result.");
            switch (code) {
                case "LOGIN", "LOGIN_OR_ACCESS" -> info.println("Check the Connection Password on the approved TFMS subscription and confirm it is active.");
                case "TCP", "DNS", "TIMEOUT" -> info.println("Check your connection and outbound TCP 55443. A different network can help isolate this.");
                case "TLS", "CERTIFICATE" -> info.println("Check your Mac clock and any network certificate inspection. Keep certificate checks enabled.");
                case "NAME_NOT_FOUND", "QUEUE", "ACCOUNT_DISABLED", "ACCESS" -> info.println("Verify the active subscription and its current connection details in SWIFT.");
            }
            System.exit(1);
        }
    }
}
