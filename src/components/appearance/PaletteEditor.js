import apiFetch from '@wordpress/api-fetch';
import {
	Button,
	ColorIndicator,
	ColorPicker,
	Dropdown,
	Notice,
	SelectControl,
	TextControl,
} from '@wordpress/components';
import { useDispatch } from '@wordpress/data';
import { useEffect, useRef, useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import { store as noticesStore } from '@wordpress/notices';

import {
	findPalette,
	getAppearanceState,
	updateAppearanceState,
} from '../../theming/appearanceStore';

const COLORS = [
	[ 'surface', () => __( 'Background', 'cortext' ) ],
	[ 'sidebar', () => __( 'Sidebar', 'cortext' ) ],
	[ 'text', () => __( 'Text', 'cortext' ) ],
	[ 'accent', () => __( 'Accent', 'cortext' ) ],
];

// Body text needs 4.5:1 on the background. The accent marks links and
// selections, which need 3:1.
const MIN_TEXT_CONTRAST = 4.5;
const MIN_ACCENT_CONTRAST = 3;

// A palette's swatches are its surface, sidebar, ink and accent: the four
// colors a palette of your own holds.
function colorsOf( palette ) {
	if ( palette.colors ) {
		return palette.colors;
	}
	const [ surface, sidebar, text, accent ] = palette.swatches;
	return { surface, sidebar, text, accent };
}

export function newId() {
	return `custom-${ Math.random().toString( 36 ).slice( 2, 10 ) }`;
}

function ColorControl( { label, color, onChange } ) {
	return (
		<Dropdown
			className="cortext-palette-editor__color"
			popoverProps={ { placement: 'left-start' } }
			renderToggle={ ( { isOpen, onToggle } ) => (
				<Button
					className="cortext-palette-editor__color-button"
					onClick={ onToggle }
					aria-expanded={ isOpen }
					__next40pxDefaultSize
				>
					<ColorIndicator colorValue={ color } />
					<span className="cortext-palette-editor__color-label">
						{ label }
					</span>
					<span className="cortext-palette-editor__hex">
						{ color }
					</span>
				</Button>
			) }
			renderContent={ () => (
				<ColorPicker
					color={ color }
					onChange={ onChange }
					enableAlpha={ false }
				/>
			) }
		/>
	);
}

// Makes or edits a palette of your own: a name and four colors. The rest of
// the palette, whether it's light or dark, and how its text and accent read
// come from the server, which also renders the live preview.
export default function PaletteEditor( {
	palette,
	scheme,
	startFrom,
	onSave,
	onDelete,
	onDone,
} ) {
	const [ draft, setDraft ] = useState( () => ( {
		id: palette?.id ?? newId(),
		name: palette?.label ?? '',
		...colorsOf( palette ?? findPalette( startFrom ) ),
	} ) );
	const [ preview, setPreview ] = useState( {
		scheme: palette?.scheme ?? scheme,
		contrast: null,
	} );
	const [ isSaving, setIsSaving ] = useState( false );
	const { createErrorNotice } = useDispatch( noticesStore );
	// The CSS this palette had before editing, to put back on cancel.
	const originalCss = useRef(
		getAppearanceState().paletteCss[ draft.id ] ?? null
	);

	useEffect( () => {
		const timer = setTimeout( () => {
			apiFetch( {
				path: '/cortext/v1/palette-preview',
				method: 'POST',
				data: { palette: { ...draft, name: draft.name.trim() } },
			} ).then( ( response ) => {
				const { paletteCss } = getAppearanceState();
				updateAppearanceState( {
					paletteCss: { ...paletteCss, [ draft.id ]: response.css },
					previewScheme: response.scheme,
					previewPalettes: { [ response.scheme ]: draft.id },
				} );
				setPreview( response );
			}, noop );
		}, 150 );
		return () => clearTimeout( timer );
	}, [ draft ] );

	const setColor = ( key, color ) =>
		setDraft( ( current ) => ( { ...current, [ key ]: color } ) );

	const close = ( { saved } ) => {
		const { paletteCss } = getAppearanceState();
		const css = { ...paletteCss };
		if ( ! saved ) {
			if ( originalCss.current === null ) {
				delete css[ draft.id ];
			} else {
				css[ draft.id ] = originalCss.current;
			}
		}
		updateAppearanceState( { paletteCss: css, previewPalettes: {} } );
		onDone();
	};

	const save = async () => {
		setIsSaving( true );
		try {
			await onSave( {
				...draft,
				name: draft.name.trim(),
				scheme: preview.scheme,
			} );
			close( { saved: true } );
		} catch {
			setIsSaving( false );
			createErrorNotice( __( 'Couldn’t save the palette.', 'cortext' ), {
				type: 'snackbar',
			} );
		}
	};

	const schemeNote =
		preview.scheme === 'dark'
			? __(
					'It’s a dark palette: use it for dark mode from Colors, under “Yours”.',
					'cortext'
			  )
			: __(
					'It’s a light palette: use it for light mode from Colors, under “Yours”.',
					'cortext'
			  );
	const textContrast = preview.contrast?.text;
	const accentContrast = preview.contrast?.accent;

	return (
		<div className="cortext-palette-editor">
			<TextControl
				label={ __( 'Name', 'cortext' ) }
				placeholder={ __( 'Late night', 'cortext' ) }
				value={ draft.name }
				onChange={ ( name ) =>
					setDraft( ( current ) => ( { ...current, name } ) )
				}
				__next40pxDefaultSize
				__nextHasNoMarginBottom
			/>
			{ palette ? null : (
				<SelectControl
					label={ __( 'Start from', 'cortext' ) }
					value=""
					onChange={ ( id ) =>
						setDraft( ( current ) => ( {
							...current,
							...colorsOf( findPalette( id ) ),
						} ) )
					}
					options={ [
						{
							value: '',
							label: __( 'Pick a palette…', 'cortext' ),
							disabled: true,
						},
						...getAppearanceState().palettes.map(
							( { id, label } ) => ( { value: id, label } )
						),
					] }
					__next40pxDefaultSize
					__nextHasNoMarginBottom
				/>
			) }
			<div className="cortext-palette-editor__colors">
				{ COLORS.map( ( [ key, label ] ) => (
					<ColorControl
						key={ key }
						label={ label() }
						color={ draft[ key ] }
						onChange={ ( color ) => setColor( key, color ) }
					/>
				) ) }
			</div>
			<p className="cortext-appearance__description" role="status">
				{ schemeNote }
			</p>
			{ textContrast && textContrast < MIN_TEXT_CONTRAST ? (
				<Notice status="warning" isDismissible={ false }>
					{ sprintf(
						/* translators: %s: contrast ratio, like "3.1". */
						__(
							'Text is hard to read on this background (%s:1). Make one of them lighter or darker.',
							'cortext'
						),
						textContrast
					) }
				</Notice>
			) : null }
			{ accentContrast && accentContrast < MIN_ACCENT_CONTRAST ? (
				<Notice status="warning" isDismissible={ false }>
					{ sprintf(
						/* translators: %s: contrast ratio, like "2.4". */
						__(
							'Links in the accent color are hard to see on this background (%s:1).',
							'cortext'
						),
						accentContrast
					) }
				</Notice>
			) : null }
			<div className="cortext-palette-editor__actions">
				{ palette ? (
					<Button
						variant="tertiary"
						isDestructive
						onClick={ () => {
							close( { saved: true } );
							onDelete( palette );
						} }
					>
						{ __( 'Delete palette', 'cortext' ) }
					</Button>
				) : null }
				<span className="cortext-palette-editor__spacer" />
				<Button
					variant="tertiary"
					onClick={ () => close( { saved: false } ) }
				>
					{ __( 'Cancel', 'cortext' ) }
				</Button>
				<Button
					variant="primary"
					onClick={ save }
					isBusy={ isSaving }
					disabled={ isSaving }
				>
					{ __( 'Save palette', 'cortext' ) }
				</Button>
			</div>
		</div>
	);
}

function noop() {}
