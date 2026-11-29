/** The three ways in to /welcome, in the order they ask the least of someone: look, then train, then read how it works. */
export const WELCOME_CHOICES = [
  { label: "Look around", href: "/demo" },
  { label: "Train with it", href: "/start" },
  { label: "See how it works", href: "/tour" },
] as const;
