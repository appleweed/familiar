// Line icons for the controls and for what the camera noticed. Drawn on a 24-unit grid.

const svg = (paths: string, transform = ''): string =>
  `<svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" ` +
  `stroke-linecap="round" stroke-linejoin="round"${transform ? ` style="transform:${transform}"` : ''}>${paths}</svg>`;
const path = (d: string): string => `<path d="${d}"/>`;

const MIC = 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3';
const CAMERA = 'M3 7.5A1.5 1.5 0 0 1 4.5 6h9A1.5 1.5 0 0 1 15 7.5v9a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 3 16.5zM15 10.5l6-3.5v10l-6-3.5';
const SLASH = 'M4 4l16 16';
const THUMB = 'M7 10v11M7 10l4-7a2 2 0 0 1 3 2l-1 5h5.5a2 2 0 0 1 2 2.4l-1.3 6a2 2 0 0 1-2 1.6H7M7 10H4v11h3';
const HAND =
  'M18 11V6a2 2 0 0 0-4 0M14 10V4a2 2 0 0 0-4 0v2M10 10.5V6a2 2 0 0 0-4 0v8M18 8a2 2 0 0 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.9-6-2.3L2.4 16a2 2 0 0 1 2.8-2.8L7 15';
const HEAD = 'M11 7a4 4 0 1 0 0 8a4 4 0 0 0 0-8zM4 21a7 7 0 0 1 14 0';
const ARROW = 'M20 12H5M11 6l-6 6l6 6';
const SMILE = 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM8.5 14a4 4 0 0 0 7 0M9 9.5v.5M15 9.5v.5';

export const ICONS = {
  mic: svg(path(MIC)),
  micOff: svg(path(MIC) + path(SLASH)),
  camera: svg(path(CAMERA)),
  cameraOff: svg(path(CAMERA) + path(SLASH)),
};

/** What the camera reports (the words after "the person"), as an icon and a short label. First match wins. */
const SEEN: Array<[RegExp, string, string]> = [
  [/thumbs up/, 'Thumbs up', svg(path(THUMB))],
  [/thumbs down/, 'Thumbs down', svg(path(THUMB), 'rotate(180deg) scaleX(-1)')],
  [/waved/, 'Wave', svg(path(HAND) + path('M2 6c.6-1.6 1.6-2.8 3-3.6'), 'rotate(-14deg)')],
  [/hold on/, 'Hold on', svg(path(HAND))],
  [/smiled/, 'Smile', svg(path(SMILE))],
  [/nodded/, 'Nod', svg(path(HEAD) + path('M21 6v8M19 8l2-2l2 2M19 12l2 2l2-2'))],
  [/shook/, 'Head shake', svg(path(HEAD) + path('M17 4h6M19 2l-2 2l2 2M21 2l2 2l-2 2'))],
  [/pointed.*left/, 'Points left', svg(path(ARROW))],
  [/pointed.*right/, 'Points right', svg(path(ARROW), 'scaleX(-1)')],
  [/pointed at the screen/, 'Points at the screen', svg('<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2.5"/>' + path('M12 2v3M12 19v3M2 12h3M19 12h3'))],
  [/pointed/, 'Points', svg(path(ARROW), 'rotate(90deg)')],
  [/left the camera/, 'Stepped away', svg(path('M9 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h3M14 8l4 4l-4 4M18 12H9'))],
  [/came back/, 'Back', svg('<circle cx="12" cy="8" r="3.5"/>' + path('M5 20c0-3.9 3.1-6.5 7-6.5s7 2.6 7 6.5'))],
  [/peace/, 'Peace sign', svg(path(HAND))],
  [/horns/, 'Rock on', svg(path(HAND))],
];

/** The chip to show for a camera event, or a plain label when there is no icon for it. */
export function seenChip(text: string): { label: string; icon: string } {
  const hit = SEEN.find(([pattern]) => pattern.test(text));
  return hit ? { label: hit[1], icon: hit[2] } : { label: text.charAt(0).toUpperCase() + text.slice(1), icon: '' };
}
