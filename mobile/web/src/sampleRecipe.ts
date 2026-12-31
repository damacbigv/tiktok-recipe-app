import type { RecipeRecord } from "./types";

/**
 * Sample recipe shown only on first launch so the app looks inviting immediately
 * and showcases grouped ingredients, tags, timing chips, and clean step cards.
 */
export function buildSampleRecipe(): RecipeRecord {
  const now = new Date().toISOString();
  return {
    id: "sample-garlic-butter-pasta",
    created_at: now,
    updated_at: now,
    status: "complete",
    source_url: "https://www.tiktok.com/",
    title: "20-Minute Garlic Butter Parmesan Pasta",
    uploader: "sample.kitchen",
    duration_string: "0:58",
    transcript_prompt: "",
    transcript_raw:
      "[00:00] This is my favorite 20-minute weeknight garlic butter pasta.\n[00:08] Boil 12 ounces of fettuccine in heavily salted water until al dente, saving a cup of pasta water.\n[00:18] Melt 4 tablespoons of butter with 1 tablespoon olive oil, then cook 5 cloves of minced garlic until fragrant.\n[00:32] Splash in the heavy cream, half a cup of pasta water, and a big handful of freshly grated parmesan.\n[00:44] Toss in the pasta, squeeze half a lemon, finish with parsley and black pepper.",
    transcript_segments: [
      { timestamp: "00:00", seconds: 0, text: "This is my favorite 20-minute weeknight garlic butter pasta." },
      {
        timestamp: "00:08",
        seconds: 8,
        text: "Boil 12 ounces of fettuccine in heavily salted water until al dente, saving a cup of pasta water.",
      },
      {
        timestamp: "00:18",
        seconds: 18,
        text: "Melt 4 tablespoons of butter with 1 tablespoon olive oil, then cook 5 cloves of minced garlic until fragrant.",
      },
      {
        timestamp: "00:32",
        seconds: 32,
        text: "Splash in the heavy cream, half a cup of pasta water, and a big handful of freshly grated parmesan.",
      },
      {
        timestamp: "00:44",
        seconds: 44,
        text: "Toss in the pasta, squeeze half a lemon, finish with parsley and black pepper.",
      },
    ],
    recipe: {
      title: "20-Minute Garlic Butter Parmesan Pasta",
      description:
        "Silky, garlicky weeknight pasta made with pantry staples. (Sample recipe — feel free to edit or delete anytime!)",
      servings: "4",
      prep_time: "5 min",
      cook_time: "15 min",
      total_time: "20 min",
      ingredients: [
        { item: "fettuccine pasta", quantity: "12", unit: "oz", notes: "", group: "Pasta" },
        { item: "kosher salt", quantity: "1", unit: "tbsp", notes: "for pasta water", group: "Pasta" },
        { item: "unsalted butter", quantity: "4", unit: "tbsp", notes: "", group: "Garlic Butter Sauce" },
        { item: "olive oil", quantity: "1", unit: "tbsp", notes: "", group: "Garlic Butter Sauce" },
        { item: "garlic", quantity: "5", unit: "cloves", notes: "finely minced", group: "Garlic Butter Sauce" },
        { item: "heavy cream", quantity: "1/2", unit: "cup", notes: "", group: "Garlic Butter Sauce" },
        { item: "parmesan cheese", quantity: "1", unit: "cup", notes: "freshly grated", group: "Garlic Butter Sauce" },
        { item: "reserved pasta water", quantity: "1/2", unit: "cup", notes: "plus more as needed", group: "Garlic Butter Sauce" },
        { item: "fresh lemon juice", quantity: "1", unit: "tbsp", notes: "", group: "Finishing" },
        { item: "fresh parsley", quantity: "2", unit: "tbsp", notes: "chopped", group: "Finishing" },
        { item: "black pepper", quantity: "1/2", unit: "tsp", notes: "freshly cracked", group: "Finishing" },
      ],
      equipment: ["Large pot", "Wide skillet", "Tongs"],
      steps: [
        {
          step_number: 1,
          title: "Cook the pasta",
          instruction:
            "Bring a large pot of generously salted water to a boil. Cook fettuccine until just al dente. Reserve 1 cup of starchy pasta water, then drain.",
          duration: "10 min",
          timestamp: "00:08",
        },
        {
          step_number: 2,
          title: "Bloom the garlic",
          instruction:
            "In a wide skillet over medium-low heat, melt butter with olive oil. Add minced garlic and stir gently for 1–2 minutes until fragrant — don't let it brown.",
          duration: "2 min",
          timestamp: "00:18",
        },
        {
          step_number: 3,
          title: "Build the silky sauce",
          instruction:
            "Pour in heavy cream and 1/2 cup warm pasta water. Simmer gently for 1 minute, then turn heat low and whisk in parmesan a handful at a time until glossy.",
          duration: "3 min",
          timestamp: "00:32",
        },
        {
          step_number: 4,
          title: "Toss and finish",
          instruction:
            "Add cooked pasta and toss vigorously with tongs, splashing in extra pasta water if needed. Finish with lemon juice, chopped parsley, and cracked black pepper.",
          duration: "1 min",
          timestamp: "00:44",
        },
      ],
      tips: [
        "Freshly grated parmesan melts smoothly; pre-shredded cheese can turn grainy.",
        "Add a pinch of red pepper flakes with the garlic for gentle heat.",
      ],
      tags: ["Sample", "Weeknight", "Pasta", "20-Min"],
      missing_or_assumed_details: [],
    },
    model_used: "sample",
    provider_mode: "open_default",
    token_usage: null,
    notes: "Sample recipe to preview your cookbook. Try tapping checkboxes, editing ingredients, or filtering by tag!",
  };
}
