import { __ } from '@wordpress/i18n';

// Presets to start from. They only seed the icon and color, so a preset
// callout is an ordinary callout once it's on the page.
export const CALLOUT_VARIATIONS = [
	{
		name: 'note',
		title: __( 'Note', 'cortext' ),
		description: __( 'A callout for side notes.', 'cortext' ),
		keywords: [ __( 'info', 'cortext' ), __( 'aside', 'cortext' ) ],
		attributes: { icon: { type: 'emoji', value: 'ℹ️' }, color: 'blue' },
	},
	{
		name: 'tip',
		title: __( 'Tip', 'cortext' ),
		description: __( 'A callout for handy tips.', 'cortext' ),
		keywords: [ __( 'hint', 'cortext' ), __( 'idea', 'cortext' ) ],
		attributes: { icon: { type: 'emoji', value: '💡' }, color: 'green' },
	},
	{
		name: 'warning',
		title: __( 'Warning', 'cortext' ),
		description: __( 'A callout for things to watch out for.', 'cortext' ),
		keywords: [ __( 'caution', 'cortext' ), __( 'alert', 'cortext' ) ],
		attributes: { icon: { type: 'emoji', value: '⚠️' }, color: 'orange' },
	},
].map( ( variation ) => ( {
	...variation,
	scope: [ 'inserter', 'transform' ],
	isActive: ( blockAttributes, variationAttributes ) =>
		blockAttributes.color === variationAttributes.color &&
		blockAttributes.icon?.type === variationAttributes.icon.type &&
		blockAttributes.icon?.value === variationAttributes.icon.value,
} ) );
