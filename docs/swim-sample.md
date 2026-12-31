# Check a TFMS subscription locally

Run one private five-minute sample. It checks whether a TFMS subscription delivers Flight, Flow and Status messages and how often fresh United mainline positions have modeled route points. No app, database, or deployment credentials are needed. The sample makes no changes to the website. It consumes real queue messages, so stop any other consumer of that queue first.

## Setup

Use an interactive Terminal, Bash, a Java 21 JDK, Node 24, curl, shasum and tar. Install the locked project dependencies with `bun install --frozen-lockfile`. On Apple Silicon, the launcher can fetch temporary copies of missing Java and Node runtimes. It verifies pinned SHA-256 digests for those archives and for the [SWIFT JumpStart distribution](https://files.swim.faa.gov/jumpstart/jumpstart-latest.tar.gz). A changed release stops the launcher until it has been reviewed. No system installation is required. Optionally set `SWIM_DOWNLOAD_CACHE` to a dedicated private directory to reuse verified public archives. Each run rechecks their digests before extraction.

```sh
bash scripts/swim/sample.sh --check
```

This downloads the client and runs a local self-test using synthetic JMS text and byte deliveries. It does not authenticate or read the queue. The program uses the kit's Solace JMS libraries, without launching its example logger.

## Sample

Keep the subscription settings in a private directory outside the checkout. Copy four fields from the [subscription page](https://portal.swim.faa.gov/) into a file named `subscription.properties`. Use the actual JMS URL, connection username, queue and connection factory. The following values are illustrative.

```properties
url=tcps://ems0.swim.faa.gov:55443
user=example
queue=example.TFMS.example.OUT
factory=example.CF
```

```sh
chmod 600 "$HOME/private/subscription.properties"
bash scripts/swim/sample.sh "$HOME/private/subscription.properties"
```

The live run verifies the TCP connection and TLS certificate before asking for a password. At the first prompt press Return to discard any keystrokes buffered during startup. Enter the **connection password** only at the second, hidden prompt. Keep it out of the file, command line, environment, tickets, screenshots and chat. The receiver allows only the TFMS message VPN and matching SWIFT broker names, uses TLS certificate and hostname checks, and requests level 1 transport compression. It uses the JNDI connection factory and queue provided for the subscription. The client must be able to reach outbound TCP port 55443. If the test fails, use the fixed `TFMS [code]` line to distinguish a network, certificate, authentication or queue issue. A login rejection can also reflect account permissions. Do not share the settings file or any raw logs.

The receiver prints numeric diagnostics and fixed messages. An optional `SWIM_REPORT_DIR` pointing to an existing private directory writes the final numeric JSON there with mode 0600. It never writes XML or per-flight records. Ctrl+C interrupts the sample. A broken pipe, connection failure or 30 seconds of silence stops the run. Do not treat a partial run as a complete sample. Automatic acknowledgment means a crash can lose data. There is no historical backfill or automatic restart.

## Read the result

- Check flight, flow and status delivery counts, drops, unrecognized envelopes and the largest observed gap. A quiet service in one sample may need another check. Flow and Status are counted by XML envelope only.
- A message can include many aircraft. UAL event counts can include redeliveries. A flight is a distinct TFMS reference. Conflicting identifiers, arrivals and cancellations close a reference. The meter holds at most 8,192 references in memory.
- Fresh positions use a two-minute cutoff. Modeled plans require usable waypoint geometry. Route text alone does not count. `positionedWithPlan / positionFlights` measures the share of fresh tracks with a plan observed during this sample. The one- and three-minute counts show startup effects. A plan may have been sent before connecting. A long-running collector will need its own coverage test.
- A projected landing time is separate from gate arrival or boarding. No forecast, passenger notification or public flight display is enabled.

Before operating continuously, measure gaps, duplicates and freshness on the intended host. Review the applicable [service agreement](https://support.swim.faa.gov/hc/en-us/articles/24963265968148-Service-Access-Agreement) and [SCDS guidelines](https://www.faa.gov/sites/faa.gov/files/air_traffic/technology/swim/governance/SCDS-Guideline-Document_v1.1_09.11.2024). Implement and verify current IndustryLADD suppression, including applicable historical restrictions, and required usage and outage notices before any external display. See [replay methodology](swim-replay.md) for the separate historical comparison.
