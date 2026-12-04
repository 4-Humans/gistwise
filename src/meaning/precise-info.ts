/** What the plugin and the command line tool share about the precise model, without loading it. */

/** The model's name, kept with the vectors it read. */
export const PRECISE_NAME = "bekko-embedding-v1-a8m";

/**
 * How cosines of the precise model turn into percentages. Measured on two real vaults (19 questions):
 * half of all parts stay under 0.12–0.28, the right answer mostly stands at 0.35–0.6.
 */
export const PRECISE_SCALE: [number, number][] = [
	[0.15, 0],
	[0.3, 40],
	[0.45, 75],
	[0.6, 95],
	[0.7, 100],
];

/** The precise model reads each section whole, with its headings: it understands a part better with what is around it, and there are far fewer sections than paragraphs. */
export const PRECISE_BY_SECTION = true;

/**
 * How much the place by words counts next to the place by meaning with the precise model: not at all. Measured on 19 real
 * questions, words added nothing (14 first, 17 in the first five, with half weight or none), and without them the results
 * stand in the order of their percent, closest first.
 */
export const PRECISE_WORDS_WEIGHT = { all: 0, some: 0 };

/** A part of a note is read with what the note is about first (title, aliases, tags, description), the way the model was measured. */
export function preciseText(about: string, text: string): string {
	return about ? `${about}\n${text}` : text;
}
