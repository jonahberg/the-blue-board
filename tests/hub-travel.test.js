import { describe, expect, it } from 'vitest';
import { hubOrder, hubs } from '../src/data/hubs/index.js';
import { hubTravel, TRAVEL_REVIEW, UNITED_2027 } from '../src/data/hub-travel.js';
import { agentMarkdown } from '../src/lib/agent-markdown.js';
import { hubFaqEntries } from '../src/lib/hub-content.js';
import { getHubRouteLastmodPaths, hubIndexLastmodPaths, newarkLastmodPaths } from '../src/lib/buildMetadata.js';

describe('airport guidance in HTML and Markdown', () => {
  it.each(hubOrder)('%s publishes a dated note linked to the airport or airline', (key) => {
    const note = hubTravel[key];
    const html = hubs[key].contentHtml;
    expect(html).toContain(note.text);
    expect(html).toContain(`href="${note.url}"`);
    expect(html).toContain(TRAVEL_REVIEW);
    expect(new URL(note.url).protocol).toBe('https:');
    expect(agentMarkdown['/hubs']).toContain(note.text);
    expect(agentMarkdown['/hubs']).toContain(`](${note.url})`);
    expect(agentMarkdown['/hubs']).toContain(TRAVEL_REVIEW);
    expect(getHubRouteLastmodPaths(key)).toContain('src/data/hub-travel.js');
    expect(html).not.toMatch(/\$\{|\bundefined\b|\bNaN\b/);
  });

  it('tracks changes to shared notes in the sitemap', () => {
    expect(hubIndexLastmodPaths).toContain('src/data/hub-travel.js');
    expect(newarkLastmodPaths).toContain('src/data/hub-travel.js');
  });

  it.each([
    ['ord', 'Terminal 2', /connected airside via the underground tunnel/],
    ['den', 'Concourses A and B', /four United Clubs on Concourse B/],
    ['ewr', 'A28 and C71', /AirTrain connects all terminals/],
    ['iah', 'Terminal B check-in has reopened', /lobby is still closed|Terminal B passengers check in at Terminal C/],
    ['sfo', 'Terminal 2 for D or E gates', /domestic flights operate from Terminal 3\./],
    ['iad', 'near C18', /D30|AeroTrain connects all concourses/],
    ['lax', 'Terminals 7 and 8', /February 5, 2027|Both terminals have United Club/],
    ['nrt', 'Central Building', /Terminal 1 satellite/i],
    ['gum', '90 minutes', /exactly 5 intermediate stops/],
  ])('%s gives the corrected passenger information in its visible FAQ', (key, wording, stale) => {
    const html = hubs[key].contentHtml;
    expect(hubFaqEntries(html).map(({ answer }) => answer).join(' ')).toContain(wording);
    expect(html).not.toMatch(stale);
  });

  it.each(['den', 'ewr', 'sfo', 'iad', 'lax'])('%s identifies 2027 additions as plans', (key) => {
    const html = hubs[key].contentHtml;
    expect(html).toContain(`href="${UNITED_2027}"`);
    expect(html).toMatch(/2027 plan|plans to add/);
  });
});
