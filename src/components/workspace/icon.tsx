const paths = {
  overview: "M3 10.5 12 3l9 7.5V21h-6v-6H9v6H3z",
  calendar: "M4 6h16v15H4z M4 10h16 M8 3v5 M16 3v5",
  requests: "M4 4h16v13h-4l-4 4-4-4H4z M8 9h8 M8 13h5",
  clients: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M22 21v-2a4 4 0 0 0-3-4 M16 3a4 4 0 0 1 0 8",
  services: "M4 7h16 M4 12h16 M4 17h16 M8 4v6 M16 9v6 M10 14v6",
  earnings: "M3 7h18v13H3z M3 7l14-4v4 M16 13h5v4h-5z",
  profile: "M10 13a4 4 0 0 0 6 .4l4-4a4 4 0 0 0-6-6l-2 2 M14 11a4 4 0 0 0-6-.4l-4 4a4 4 0 0 0 6 6l2-2",
  settings: "M4 6h16 M4 12h16 M4 18h16 M9 4v4 M15 10v4 M9 16v4",
  help: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20 M9 9a3 3 0 1 1 4 2.8c-1 .4-1 1-1 2.2 M12 17h.01",
  more: "M4 6h16 M4 12h16 M4 18h16",
  bell: "M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9 M10 21h4",
  plus: "M12 5v14 M5 12h14",
  arrow: "M5 12h14 M13 6l6 6-6 6",
  chevron: "m9 6 6 6-6 6",
  clock: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20 M12 6v6l4 2",
} as const;

export function WorkspaceIcon({ name }: { name: keyof typeof paths }) {
  return <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}
