import { ColorPalette } from '@wordpress/components';
import { useInstanceId } from '@wordpress/compose';
import { __ } from '@wordpress/i18n';

import { enterPeek, focusPeek, leavePeek } from './peek';
import { resolvePalette, variantId } from '../../theming/variants';

// Accent names are the palette's own words ("teal", "mauve"), shown as
// names, like palette names.
const accentLabel = ( name ) =>
	name.charAt( 0 ).toUpperCase() + name.slice( 1 );

// The family's accents in the colors of the side being shown, in line
// under the palette in use, as its versions are: WordPress's own palette,
// with the one in use named beside the label. The version's own accent, when no named one
// matches it, comes first as "Default". Picking one applies it to both
// sides, where a side without it keeps its own.
export function AccentControl( {
	palettes,
	lightPalette,
	darkPalette,
	scheme,
	setPalettes,
} ) {
	const light = resolvePalette( palettes, lightPalette );
	const dark = resolvePalette( palettes, darkPalette );
	const shown = scheme === 'dark' ? dark : light;
	const shownBase = resolvePalette( palettes, shown.base ?? shown.id );
	// The accent the version comes with, before any picked.
	const own = resolvePalette(
		palettes,
		variantId( shownBase, '', shown.version )
	).swatches[ 3 ];
	const named = ( shownBase.accents ?? [] ).map( ( accent ) => ( {
		name: accentLabel( accent.name ),
		color: accent.color,
		key: accent.name,
	} ) );
	const colors = named.some( ( accent ) => accent.color === own )
		? named
		: [
				{ name: __( 'Default', 'cortext' ), color: own, key: '' },
				...named,
		  ];
	const current = colors.find(
		( accent ) => accent.color === shown.swatches[ 3 ]
	);

	const sideWith = ( palette, accent ) => {
		const base = resolvePalette( palettes, palette.base ?? palette.id );
		return variantId( base, accent, palette.version );
	};

	const pick = ( color ) => {
		const picked = colors.find( ( accent ) => accent.color === color );
		if ( ! picked ) {
			return;
		}
		setPalettes(
			sideWith( light, picked.key ),
			sideWith( dark, picked.key )
		);
	};

	const id = useInstanceId( AccentControl, 'cortext-accent' );

	// Resting on an accent previews it on the side shown. WordPress's
	// palette takes no props per color, so the group finds the color under
	// the pointer or the focus by its name.
	const accentAt = ( target ) => {
		const option = target.closest?.(
			'.components-circular-option-picker__option'
		);
		const name = option?.getAttribute( 'aria-label' );
		return colors.find( ( accent ) => accent.name === name );
	};
	const peekHandlers = {
		onMouseOver: ( event ) => {
			const accent = accentAt( event.target );
			if ( accent && accent !== peekHandlers.last ) {
				peekHandlers.last = accent;
				enterPeek( scheme, sideWith( shown, accent.key ) );
			}
		},
		onMouseLeave: () => {
			peekHandlers.last = null;
			leavePeek();
		},
		onFocus: ( event ) => {
			const accent = accentAt( event.target );
			if ( accent ) {
				focusPeek( scheme, sideWith( shown, accent.key ) );
			}
		},
		onBlur: ( event ) => {
			if ( ! event.currentTarget.contains( event.relatedTarget ) ) {
				leavePeek();
			}
		},
	};
	return (
		<div className="cortext-appearance__family-accent">
			<span
				id={ `${ id }-label` }
				className="cortext-appearance__variant-label"
			>
				{ __( 'Accent', 'cortext' ) }
				<span className="cortext-appearance__setting-value">
					{ current?.name }
				</span>
			</span>
			<div
				role="group"
				aria-labelledby={ `${ id }-label` }
				{ ...peekHandlers }
			>
				<ColorPalette
					colors={ colors }
					value={ shown.swatches[ 3 ] }
					onChange={ pick }
					disableCustomColors
					clearable={ false }
				/>
			</div>
		</div>
	);
}
