import { __ } from '@wordpress/i18n';
import { caution, comment, info, tip } from '@wordpress/icons';

// Presets to start from. They only seed the icon and color, so a preset
// callout is an ordinary callout once it's on the page. The plain "Callout"
// entry is one of them, so a new callout starts gray instead of colorless.
export const CALLOUT_VARIATIONS = [
	{
		name: 'callout',
		icon: comment,
		title: __( 'Callout', 'cortext' ),
		isDefault: true,
		attributes: {
			icon: { type: 'emoji', value: '💡' },
			backgroundColor: 'gray-tint',
		},
	},
	{
		name: 'note',
		icon: info,
		title: __( 'Note', 'cortext' ),
		description: __( 'A callout for side notes.', 'cortext' ),
		keywords: [ __( 'info', 'cortext' ), __( 'aside', 'cortext' ) ],
		attributes: {
			icon: { type: 'emoji', value: 'ℹ️' },
			backgroundColor: 'blue-tint',
		},
	},
	{
		name: 'tip',
		icon: tip,
		title: __( 'Tip', 'cortext' ),
		description: __( 'A callout for handy tips.', 'cortext' ),
		keywords: [ __( 'hint', 'cortext' ), __( 'idea', 'cortext' ) ],
		attributes: {
			icon: { type: 'emoji', value: '💡' },
			backgroundColor: 'green-tint',
		},
	},
	{
		name: 'warning',
		icon: caution,
		title: __( 'Warning', 'cortext' ),
		description: __( 'A callout for things to watch out for.', 'cortext' ),
		keywords: [ __( 'caution', 'cortext' ), __( 'alert', 'cortext' ) ],
		attributes: {
			icon: { type: 'emoji', value: '⚠️' },
			backgroundColor: 'orange-tint',
		},
	},
].map( ( variation ) => ( {
	...variation,
	scope: [ 'inserter', 'transform' ],
	isActive: ( blockAttributes, variationAttributes ) =>
		blockAttributes.backgroundColor ===
			variationAttributes.backgroundColor &&
		! blockAttributes.textColor &&
		blockAttributes.icon?.type === variationAttributes.icon.type &&
		blockAttributes.icon?.value === variationAttributes.icon.value,
} ) );
