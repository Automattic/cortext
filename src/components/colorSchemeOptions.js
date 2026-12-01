import { __ } from '@wordpress/i18n';
import { desktop, Icon } from '@wordpress/icons';

// @wordpress/icons does not ship sun/moon glyphs, so inline them here.
const sunIcon = (
	<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">
		<circle cx="12" cy="12" r="4" />
		<path
			d="M12 3v2m0 14v2M3 12h2m14 0h2M5.6 5.6l1.4 1.4m10 10 1.4 1.4M5.6 18.4 7 17m10-10 1.4-1.4"
			stroke="currentColor"
			strokeWidth="1.5"
			strokeLinecap="round"
			fill="none"
		/>
	</svg>
);

const moonIcon = (
	<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">
		<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" />
	</svg>
);

// The color schemes people can pick, in the order every picker lists them.
export function colorSchemeOptions() {
	return [
		{ value: 'light', label: __( 'Light', 'cortext' ), icon: sunIcon },
		{ value: 'dark', label: __( 'Dark', 'cortext' ), icon: moonIcon },
		{
			value: 'auto',
			label: __( 'Match system', 'cortext' ),
			icon: <Icon icon={ desktop } />,
		},
	];
}

export { sunIcon, moonIcon };
