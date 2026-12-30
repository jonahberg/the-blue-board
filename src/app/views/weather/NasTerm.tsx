import { TooltipProvider } from '@/components/ui/tooltip';
import { JargonTerm } from '../../features/JargonTerm';

type NasTextPart = { text: string; explanation?: string };

/** Keep FAA wording and spacing intact. Only terms with a definition are controls. */
export function NasText({ parts }: { parts: readonly NasTextPart[] }) {
  return (
    <TooltipProvider delayDuration={200}>
      {parts.map(({ text, explanation }, index) => explanation ? (
        <JargonTerm key={index + text} description={explanation}
          className="max-w-full min-w-11 justify-center text-left whitespace-normal decoration-muted-foreground wrap-anywhere pointer-fine:md:min-w-0">
          {text}
        </JargonTerm>
      ) : text)}
    </TooltipProvider>
  );
}
