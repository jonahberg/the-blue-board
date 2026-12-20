import { Button } from '@/components/ui/button';
import {
  ABOUT_INTRO_LINE,
  DONATE_MONTHLY_LABEL,
  DONATE_LABEL,
  aboutLadder,
  donationHref,
  donationLabel,
} from '@/lib/donations.js';
import { hasMonthlySupport, monthlySupportUrl } from '@/lib/support-link.js';

export function AboutSupport() {
  const monthly = hasMonthlySupport() ? monthlySupportUrl('about-monthly') : null;
  const ladder = aboutLadder();

  return (
    <section aria-labelledby="donate-heading" className="rounded-md border p-3.5">
      <h3
        id="donate-heading"
        className="font-mono text-[10px] font-semibold uppercase tracking-wider text-muted-foreground"
      >
        {DONATE_LABEL}
      </h3>
      <p className="mt-1.5">{ABOUT_INTRO_LINE}</p>

      <div className="mt-3 flex flex-wrap gap-2">
        <Button asChild className="min-h-11 pointer-fine:md:min-h-9">
          <a href={donationHref('about')} target="_blank" rel="noopener noreferrer" data-support="about">
            {donationLabel()}
          </a>
        </Button>
        {monthly ? (
          <Button asChild variant="outline" className="min-h-11 pointer-fine:md:min-h-9">
            <a href={monthly} target="_blank" rel="noopener noreferrer" data-support="about-monthly">
              {DONATE_MONTHLY_LABEL}
            </a>
          </Button>
        ) : null}
      </div>

      {ladder ? (
        <div className="mt-2 flex flex-wrap items-center gap-1.5" data-support-ladder>
          {ladder.amounts.map((step) => (
            <Button key={step.amount} asChild variant="outline" size="sm" className="min-h-11 px-3 text-xs pointer-fine:md:min-h-8">
              <a href={step.href} target="_blank" rel="noopener noreferrer" data-support={step.placement}>
                {step.text}
              </a>
            </Button>
          ))}
          <a
            href={ladder.other.href}
            target="_blank"
            rel="noopener noreferrer"
            data-support={ladder.other.placement}
            className="inline-flex min-h-11 items-center px-1 text-xs text-primary underline underline-offset-2 pointer-fine:md:min-h-8"
          >
            {ladder.other.text}
          </a>
        </div>
      ) : null}
    </section>
  );
}
