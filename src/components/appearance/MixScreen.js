import { Button, Notice } from '@wordpress/components';
import { useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';

import PaletteSelect from './PaletteSelect';

// The light palette from one family and the dark one from another. Picking
// a side previews it, and the other side gets a suggestion when the one
// picked was made to go with something else.
export default function MixScreen( {
	palettes,
	lightPalette,
	darkPalette,
	setPalette,
	onPreviewScheme,
} ) {
	// The side picked last; the suggestion goes on the other one.
	const [ lastPicked, setLastPicked ] = useState( 'dark' );
	const selected = { light: lightPalette, dark: darkPalette };
	const byId = Object.fromEntries(
		palettes.map( ( palette ) => [ palette.id, palette ] )
	);

	const suggestion = ( scheme ) => {
		const other = scheme === 'light' ? 'dark' : 'light';
		const from = byId[ selected[ other ] ];
		const to = from?.pair ? byId[ from.pair ] : null;
		if ( scheme === lastPicked || ! to || to.id === selected[ scheme ] ) {
			return null;
		}
		return (
			<Notice status="info" isDismissible={ false }>
				{ sprintf(
					/* translators: %s: name of the palette picked on the other side, like "Tokyo Night dark". */
					__( 'Made to go with %s.', 'cortext' ),
					from.label
				) }{ ' ' }
				<Button
					variant="link"
					onClick={ () => {
						setPalette( to.id );
						onPreviewScheme( scheme );
					} }
				>
					{ sprintf(
						/* translators: %s: name of the suggested palette, like "Tokyo Night light". */
						__( 'Use %s', 'cortext' ),
						to.label
					) }
				</Button>
			</Notice>
		);
	};

	const side = ( scheme, label ) => (
		<div className="cortext-appearance__section">
			<PaletteSelect
				label={ label }
				palettes={ palettes.filter(
					( palette ) => palette.scheme === scheme
				) }
				value={ selected[ scheme ] }
				onFocus={ () => onPreviewScheme( scheme ) }
				onChange={ ( id ) => {
					setPalette( id );
					setLastPicked( scheme );
					onPreviewScheme( scheme );
				} }
			/>
			{ suggestion( scheme ) }
		</div>
	);

	return (
		<>
			<p className="cortext-appearance__description">
				{ __(
					'Light from one family, dark from another. Picking a family on Colors undoes this.',
					'cortext'
				) }
			</p>
			{ side( 'light', __( 'Light palette', 'cortext' ) ) }
			{ side( 'dark', __( 'Dark palette', 'cortext' ) ) }
		</>
	);
}
