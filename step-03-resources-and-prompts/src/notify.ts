// Tells listening clients that the list of note resources changed.
// index.ts plugs in the real sender (the handler's notify controls) when the Worker starts.
// This holds a function, not data, so nothing from one request is kept for the next.
let sendResourcesChanged: () => void = () => {};

export function onNotesChanged(sender: () => void): void {
  sendResourcesChanged = sender;
}

export function notesChanged(): void {
  sendResourcesChanged();
}
