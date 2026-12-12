export const errorKinds = ["render", "exception", "rejection"] as const;
export type ErrorKind = typeof errorKinds[number];
export const errorNames = ["Error", "TypeError", "ReferenceError", "RangeError", "SyntaxError", "ChunkLoadError", "Unknown"] as const;
export const screens = ["grocery-list", "family-management", "family-setup", "families", "settings", "other"] as const;
