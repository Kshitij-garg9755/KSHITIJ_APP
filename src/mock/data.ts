export type Person = {
  id: string;
  name: string;
  username: string;
  avatar: string;
  verified?: boolean;
  online?: boolean;
};

export const people: Person[] = [
  { id: "1", name: "Aarav Mehta", username: "aarav.me", avatar: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Crect width='160' height='160' fill='%237657F5'/%3E%3Ctext x='80' y='104' text-anchor='middle' font-size='68' fill='white' font-family='Arial'%3EA%3C/text%3E%3C/svg%3E", verified: true, online: true },
  { id: "2", name: "Mira Kapoor", username: "mira.k", avatar: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Crect width='160' height='160' fill='%23EC6F91'/%3E%3Ctext x='80' y='104' text-anchor='middle' font-size='68' fill='white' font-family='Arial'%3EM%3C/text%3E%3C/svg%3E", verified: true, online: true },
  { id: "3", name: "Theo Silva", username: "theosilva", avatar: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Crect width='160' height='160' fill='%234BAE90'/%3E%3Ctext x='80' y='104' text-anchor='middle' font-size='68' fill='white' font-family='Arial'%3ET%3C/text%3E%3C/svg%3E", online: true },
  { id: "4", name: "Naina Shah", username: "nainashah", avatar: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Crect width='160' height='160' fill='%23E09B4A'/%3E%3Ctext x='80' y='104' text-anchor='middle' font-size='68' fill='white' font-family='Arial'%3EN%3C/text%3E%3C/svg%3E", verified: true },
  { id: "5", name: "Zayn Ali", username: "zayn.frames", avatar: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Crect width='160' height='160' fill='%234D78A8'/%3E%3Ctext x='80' y='104' text-anchor='middle' font-size='68' fill='white' font-family='Arial'%3EZ%3C/text%3E%3C/svg%3E" },
];

export const exploreMedia = [
  { id: "e1", colors: ["#7657F5", "#b9aaff"], kind: "Photo", tall: true },
  { id: "e2", colors: ["#24333e", "#7797a8"], kind: "Reel", tall: false },
  { id: "e3", colors: ["#d06b55", "#f3bd91"], kind: "Photo", tall: true },
  { id: "e4", colors: ["#2d5a50", "#a9bba6"], kind: "Reel", tall: false },
  { id: "e5", colors: ["#bb6f90", "#5e3e75"], kind: "Photo", tall: false },
  { id: "e6", colors: ["#cc9a58", "#634939"], kind: "Reel", tall: true },
  { id: "e7", colors: ["#3c6a89", "#b6cbd8"], kind: "Photo", tall: false },
  { id: "e8", colors: ["#816ca2", "#dac8a8"], kind: "Reel", tall: false },
];

export const trendingHashtags = [
  { tag: "#midnightmusic", posts: "18k" },
  { tag: "#madeinindia", posts: "15k" },
  { tag: "#slowtravel", posts: "12k" },
  { tag: "#creativelife", posts: "9k" },
];
