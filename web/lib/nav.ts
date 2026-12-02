export const EXPERIENCE = [
  { href: "/challenge", label: "Live challenge" },
  { href: "/drill", label: "Recorded drill" },
];

export const RESEARCH = [
  { href: "/how", label: "The design" },
  { href: "/compare", label: "Comparison" },
];

export const NAV = [
  { href: "/challenge", label: "Experience", section: EXPERIENCE.map((x) => x.href) },
  { href: "/use", label: "Vault", section: ["/use"] },
  { href: "/verify", label: "Verify", section: ["/verify"] },
  { href: "/build", label: "Build", section: ["/build"] },
  { href: "/how", label: "How it works", section: RESEARCH.map((x) => x.href) },
];
