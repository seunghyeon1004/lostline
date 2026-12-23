// The questions and answers on a demo desk's open counter, where a visitor plays the staff
// and hands in an item. Everything there is picked from a list, so nobody can type into a
// desk. No seeded item uses these answers, so showing the list gives nothing away.
export const COUNTER_QUESTIONS = [
  {
    id: "tied",
    question: "What is tied to it?",
    answers: [
      { id: "bell", text: "A small bell", accept: ["bell"] },
      { id: "crane", text: "A paper crane", accept: ["crane", "origami"] },
      { id: "shoelace", text: "A yellow shoelace", accept: ["shoelace", "lace"] },
      { id: "car", text: "A toy car", accept: ["car"] },
    ],
  },
  {
    id: "drawn",
    question: "What has someone drawn on it?",
    answers: [
      { id: "octopus", text: "An octopus", accept: ["octopus"] },
      { id: "pineapple", text: "A pineapple", accept: ["pineapple"] },
      { id: "hedgehog", text: "A hedgehog", accept: ["hedgehog"] },
      { id: "kite", text: "A kite", accept: ["kite"] },
    ],
  },
];
