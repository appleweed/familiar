// Gestures the agent can ask for by name. Shared by the page and the server:
// keep this file free of browser APIs.
export const GESTURES = ['shrug', 'present', 'excited', 'heart', 'whoa', 'think', 'wave', 'cheer', 'point'] as const;
export type Gesture = (typeof GESTURES)[number];
