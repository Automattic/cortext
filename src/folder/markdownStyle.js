import { addFilter } from '@wordpress/hooks';

// Blocks read from a Markdown file remember how it wrote them (list marker,
// code fence, underlined heading, underscore emphasis, a callout's alert
// marker, an image or a file) in this attribute,
// so the file is written back the same way. Registering it keeps it through
// editing; see `includes/Markdown/SourceStyle.php`.
export const MARKDOWN_STYLE_ATTRIBUTE = 'markdownStyle';

export const MARKDOWN_STYLE_BLOCKS = [
	'core/paragraph',
	'core/heading',
	'core/list',
	'core/code',
	'core/image',
	'core/audio',
	'core/video',
	'core/file',
	'core/gallery',
	'core/table',
	'cortext/callout',
	'cortext/large-file',
];

/**
 * Block settings with the Markdown style attribute, for the blocks that
 * can hold it.
 *
 * @param {Object} settings Block settings.
 * @param {string} name     Block name.
 * @return {Object} Settings.
 */
export function withMarkdownStyle( settings, name ) {
	if ( ! MARKDOWN_STYLE_BLOCKS.includes( name ) ) {
		return settings;
	}
	return {
		...settings,
		attributes: {
			...settings.attributes,
			[ MARKDOWN_STYLE_ATTRIBUTE ]: { type: 'object' },
		},
	};
}

addFilter(
	'blocks.registerBlockType',
	'cortext/markdown-style',
	withMarkdownStyle
);
