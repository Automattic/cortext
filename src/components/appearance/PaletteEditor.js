import apiFetch from '@wordpress/api-fetch';
import {
	Button,
	ColorIndicator,
	ColorPicker,
	Dropdown,
	Notice,
	SelectControl,
	TextControl,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalToggleGroupControl as ToggleGroupControl,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalToggleGroupControlOption as ToggleGroupControlOption,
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

// Makes or edits a palette of your own: the mode it's for, a name and four
// colors. A new one starts from the palette in use for that mode. The rest
// of the palette, whether its background suits the mode, and how its text
// and accent read come from the server, which also renders the live
// preview.
export default function PaletteEditor( {
	palette,
	scheme,
	startFrom = {},
	onSave,
	onDelete,
	onDone,
} ) {
	const [ draft, setDraft ] = useState( () => {
		const mode = palette?.scheme ?? scheme ?? 'light';
		return {
			id: palette?.id ?? newId(),
			name: palette?.label ?? '',
			scheme: mode,
			...colorsOf( palette ?? findPalette( startFrom[ mode ] ) ),
		};
	} );
	// A new palette's colors follow the mode until you change one.
	const [ isTouched, setTouched ] = useState( Boolean( palette ) );
	const [ preview, setPreview ] = useState( {
		fits: true,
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

	const setColor = ( key, color ) => {
		setTouched( true );
		setDraft( ( current ) => ( { ...current, [ key ]: color } ) );
	};

	const setMode = ( mode ) =>
		setDraft( ( current ) => ( {
			...current,
			scheme: mode,
			...( isTouched
				? {}
				: colorsOf( findPalette( startFrom[ mode ] ) ) ),
		} ) );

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
			await onSave( { ...draft, name: draft.name.trim() } );
			close( { saved: true } );
		} catch {
			setIsSaving( false );
			createErrorNotice( __( 'Couldn’t save the palette.', 'cortext' ), {
				type: 'snackbar',
			} );
		}
	};

	const textContrast = preview.contrast?.text;
	const accentContrast = preview.contrast?.accent;

	return (
		<div className="cortext-palette-editor">
			<ToggleGroupControl
				label={ __( 'For', 'cortext' ) }
				value={ draft.scheme }
				onChange={ setMode }
				isBlock
				__next40pxDefaultSize
				__nextHasNoMarginBottom
			>
				<ToggleGroupControlOption
					value="light"
					label={ __( 'Light mode', 'cortext' ) }
				/>
				<ToggleGroupControlOption
					value="dark"
					label={ __( 'Dark mode', 'cortext' ) }
				/>
			</ToggleGroupControl>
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
					onChange={ ( id ) => {
						setTouched( true );
						setDraft( ( current ) => ( {
							...current,
							...colorsOf( findPalette( id ) ),
						} ) );
					} }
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
			{ preview.fits ? null : (
				<Notice status="warning" isDismissible={ false }>
					{ draft.scheme === 'dark'
						? __(
								'This background is light for dark mode. Text and borders may not read well.',
								'cortext'
						  )
						: __(
								'This background is dark for light mode. Text and borders may not read well.',
								'cortext'
						  ) }
				</Notice>
			) }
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
