// What clients say, in their own (approved) words. One list, so the home page and the landing pages
// always show the same wording. `logo` = public/clients/<logo>.webp and is also the quote's key.
export const QUOTES = [
  {
    text: "We look after properties for many landlords, and the monthly statements used to take us days. Now rent payments go to the right tenant on their own, and the statements are ready when we need them. Our landlords trust our numbers more than before.",
    name: "Orocho Eugene", role: "CEO, Great Lansba Realtors", logo: "great-lansba",
  },
  {
    text: "Before Milik, we wrote every job in a book and counted the money at night. Now every M-Pesa payment shows up on its own and the customer gets a message straight away. I can see the day's sales and what each worker has earned, even when I am not at the shop.",
    name: "Alex Mwendwa", role: "CEO, Lex Car, Carpet & Sofa Cleaners", logo: "lex",
  },
];

export const quoteByLogo = Object.fromEntries(QUOTES.map((q) => [q.logo, q]));
