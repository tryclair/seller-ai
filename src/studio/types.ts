// The image types Studio offers, taken from the listing-image-set and a-plus-image-suite skills.
// Each brief controls the scene, angle, light and layout. The product itself always comes from the
// source photo, so the model never invents how it looks (the compliant-main-image rule).
export type ImageType = {
  id: string;
  group: 'Listing images' | 'A+ content';
  name: string;
  why: string;
  /** A+ modules are wide (970 x 600); listing images are square. */
  wide?: boolean;
  /** Fixed rules shown to the user and added to the brief. */
  rules?: string[];
  /** Feature callouts come from the listing's own title. */
  callouts?: boolean;
  brief: string;
};
export const IMAGE_TYPES: ImageType[] = [
  {
    id: 'main',
    group: 'Listing images',
    name: 'Main image',
    why: '3/4 hero on pure white. Depth versus flat competitor shots.',
    rules: [
      'Pure white background',
      'Product fills 85% or more',
      'No text, badges or props',
      'Square',
    ],
    brief:
      'An Amazon main image. Show the product at a slight 3/4 angle on a pure white background (RGB 255,255,255), filling about 85% of the frame, with soft even studio light and a faint natural shadow under it. No text, logos, badges, props, hands or extra items.',
  },
  {
    id: 'lifestyle',
    group: 'Listing images',
    name: 'Lifestyle: in use',
    why: 'The product in its natural use scene.',
    brief:
      'A lifestyle photo showing the product being used in its natural, realistic setting. The product stays the clear subject, sharp and prominent. Natural light, uncluttered scene, no text.',
  },
  {
    id: 'infographic',
    group: 'Listing images',
    name: 'Infographic',
    why: 'Callouts for 4–5 features from your own title.',
    callouts: true,
    brief:
      'A clean Amazon infographic. Product centred on a light, simple background with 4 short feature callouts placed around it, each with a thin line or small icon pointing to the relevant part. Large, legible sans-serif text. Use only the callout wording given below, spelled exactly.',
  },
  {
    id: 'closeup',
    group: 'Listing images',
    name: 'Close-up',
    why: 'Detail or texture, shallow depth of field. Builds trust.',
    brief:
      'A macro close-up of the most important detail or material of the product, shallow depth of field, warm soft light. No text.',
  },
  {
    id: 'flatlay',
    group: 'Listing images',
    name: 'Flat lay',
    why: 'Overhead styled scene. Brand story, reads well on mobile.',
    brief:
      'An overhead flat-lay photo of the product with a few complementary everyday items arranged neatly around it on a clean surface. The product is the largest and most central item. No text.',
  },
  {
    id: 'angle',
    group: 'Listing images',
    name: 'Second angle',
    why: 'Alternate angle on white for reassurance.',
    brief:
      'The product from a different angle than the source photo (side, back or top), on a pure white background, filling most of the frame. No text.',
  },
  {
    id: 'scale',
    group: 'Listing images',
    name: 'Size and scale',
    why: 'Shows true size next to something familiar.',
    brief:
      'A photo that makes the true size of the product obvious: show it held in a hand or next to a familiar everyday object at correct real-world scale. Keep proportions realistic. No text.',
  },
  {
    id: 'howto',
    group: 'Listing images',
    name: 'How to use',
    why: 'Two to four steps, one action each.',
    brief:
      'A simple how-to-use image in 3 panels, each showing one clear step of using or fitting the product, with a small step number in each panel. No other text.',
  },
  {
    id: 'compare',
    group: 'Listing images',
    name: 'Comparison',
    why: 'Side by side with a generic “other”. No competitor names.',
    brief:
      'A side-by-side comparison: this product on the left, a plain unbranded generic alternative on the right, showing a visible quality difference. Label them only “Ours” and “Others”. No brand names, no logos.',
  },
  {
    id: 'gift',
    group: 'Listing images',
    name: 'Gift or seasonal',
    why: 'Subtle seasonal or gifting context.',
    brief:
      'A warm gifting scene: the product presented as a gift with subtle festive touches (wrapping, ribbon, soft lights) that do not cover it. No text.',
  },
  {
    id: 'aplus_banner',
    group: 'A+ content',
    name: 'Brand story banner',
    why: 'Wide banner that sets the brand mood.',
    wide: true,
    brief:
      'A wide Amazon A+ brand banner: the product on the right third in an aspirational setting that fits its category, with calm empty space on the left for text to be added later. No text in the image.',
  },
  {
    id: 'aplus_feature',
    group: 'A+ content',
    name: 'Feature module',
    why: 'One feature, one image.',
    wide: true,
    brief:
      'A wide Amazon A+ feature image focused on one key feature of the product, shown large and clearly, on a clean background with space on one side. No text in the image.',
  },
  {
    id: 'aplus_lifestyle',
    group: 'A+ content',
    name: 'Lifestyle module',
    why: 'Wide scene with the product in use.',
    wide: true,
    brief:
      'A wide Amazon A+ lifestyle photo of the product being used in a realistic everyday scene, the product clearly visible. No text.',
  },
  {
    id: 'aplus_compare',
    group: 'A+ content',
    name: 'Comparison module',
    why: 'Your product beside a generic alternative.',
    wide: true,
    brief:
      'A wide comparison layout: this product beside a plain unbranded alternative, highlighting clear quality differences visually. Label them only “Ours” and “Others”. No brand names.',
  },
];
export const imageType = (id: string) => IMAGE_TYPES.find((t) => t.id === id);
// Feature phrases from the listing's own title ("Case | Shockproof | Slim Fit"), so an infographic
// never claims anything the listing does not already say.
export function callouts(title: string | null | undefined): string[] {
  const parts = (title ?? '')
    .split(/\s*\|\s*|\s+[–-]\s+|,\s+/)
    .map((p) => p.trim())
    .filter((p) => p.length >= 4 && p.length <= 40);
  return [...new Set(parts.slice(1))].slice(0, 4);
}
export function buildPrompt(t: ImageType, title: string | null, notes: string, option: number) {
  const lines = [
    'Use the attached photo as the only reference for the product. Keep the product exactly as it appears: same shape, colours, materials, printing, logos and proportions. Do not add, remove or redesign any part of it.',
    `Product: ${title ?? 'the product in the photo'}.`,
    t.brief,
  ];
  if (t.callouts) {
    const list = callouts(title);
    lines.push(
      list.length
        ? `Callouts (use exactly these, nothing else): ${list.map((c) => `“${c}”`).join('; ')}.`
        : 'No callout text is available; show the features visually without words.',
    );
  }
  if (notes.trim()) lines.push(`Extra direction from the seller: ${notes.trim()}`);
  // Each of the four options asks for a different take, so they do not come back near-identical.
  lines.push(
    [
      'Composition: the most straightforward version.',
      'Composition: a different camera angle and framing from the usual.',
      'Composition: a different setting or background tone.',
      'Composition: a bolder, more striking take while staying realistic.',
    ][option] ?? '',
  );
  lines.push('Photorealistic, high resolution, sharp focus, no watermarks.');
  return lines.filter(Boolean).join('\n');
}
