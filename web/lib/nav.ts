export const EXPERIENCE = [
  { href: "/challenge", label: "Live challenge" },
  { href: "/drill", label: "Recorded drill" },
  { href: "/use", label: "Use with QoreX" },
];

export const RESEARCH = [
  { href: "/how", label: "How it works" },
  { href: "/compare", label: "Comparison" },
];

export const NAV = [
  { href: "/challenge", label: "Experience", section: EXPERIENCE.map((x) => x.href) },
  { href: "/verify", label: "Verify", section: ["/verify"] },
  { href: "/build", label: "Build", section: ["/build"] },
  { href: "/how", label: "Research", section: RESEARCH.map((x) => x.href) },
];
