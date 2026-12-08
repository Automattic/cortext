import apiFetch from '@wordpress/api-fetch';
import { Button, Icon } from '@wordpress/components';
import { store as coreStore, useEntityProp } from '@wordpress/core-data';
import { useDispatch } from '@wordpress/data';
import { useEffect, useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import { chevronLeft, globe } from '@wordpress/icons';
import { store as noticesStore } from '@wordpress/notices';

import ColorSchemeControl from '../ColorSchemeControl';
import InterfaceSection, { InterfaceSpecimen } from './InterfaceSection';
import PaletteEditor from './PaletteEditor';
import PaletteScreen from './PaletteScreen';
import PaletteSwatches from './PaletteSwatches';
import PublishedSection from './PublishedSection';
import StyleSection from './StyleSection';
import SummaryRow from './SummaryRow';
import useAppearance from '../../hooks/useAppearance';
import { canManageCortextSettings } from '../../settings';
import {
	getAppearanceState,
	updateAppearanceState,
	useAppearanceState,
} from '../../theming/appearanceStore';

import './AppearanceSidebar.scss';

const DEFAULT_PALETTE = { light: 'cortext-light', dark: 'cortext-dark' };
const DEFAULT_PUBLISHED = {
	mode: 'site',
	light: DEFAULT_PALETTE.light,
	dark: DEFAULT_PALETTE.dark,
};

export function closeAppearance() {
	updateAppearanceState( {
		isOpen: false,
		previewTarget: 'page',
		previewScheme: null,
		previewPalettes: {},
	} );
}

// What's stored for a palette of your own.
function stored( palette ) {
	return { id: palette.id, name: palette.name, ...palette.colors };
}

function savePalettes( palettes ) {
	return apiFetch( {
		path: '/wp/v2/users/me',
		method: 'POST',
		data: {
			meta: {
				cortext_palettes: palettes
					.filter( ( palette ) => palette.colors )
					.map( stored ),
			},
		},
	} );
}

// The site's document style and published look, saved as soon as they
// change. Only people who manage the site get these.
function useSiteSettings() {
	const [ style, setStyle ] = useEntityProp(
		'root',
		'site',
		'cortext_document_style'
	);
	const [ published, setPublished ] = useEntityProp(
		'root',
		'site',
		'cortext_public_appearance'
	);
	const { saveEditedEntityRecord } = useDispatch( coreStore );
	const { createErrorNotice } = useDispatch( noticesStore );
	const save = async () => {
		try {
			await saveEditedEntityRecord( 'root', 'site', undefined, {
				throwOnError: true,
			} );
		} catch {
			createErrorNotice(
				__( 'Couldn’t save the site’s appearance.', 'cortext' ),
				{ type: 'snackbar' }
			);
		}
	};
	return {
		style,
		// A value the schema doesn't accept comes back as null.
		published:
			published === undefined
				? undefined
				: published ?? DEFAULT_PUBLISHED,
		pickStyle: ( id ) => {
			setStyle( id );
			updateAppearanceState( { style: id } );
			save();
		},
		setPublished: ( next ) => {
			setPublished( next );
			save();
		},
	};
}

function styleLabel( id ) {
	return (
		( window.cortextBootstrap?.styles ?? [] ).find(
			( style ) => style.id === id
		)?.label ?? ''
	);
}

function StyleVisual( { id } ) {
	const style = ( window.cortextBootstrap?.styles ?? [] ).find(
		( entry ) => entry.id === id
	);
	return (
		<span
			className="cortext-appearance__specimen"
			style={ {
				fontFamily: style?.fontDisplay,
				fontWeight: style?.weight,
			} }
		>
			Aa
		</span>
	);
}

// The overview's rows for the site's settings.
function SiteRows( { onOpen } ) {
	const { style, published } = useSiteSettings();
	if ( style === undefined || published === undefined ) {
		return null;
	}
	return (
		<>
			<SummaryRow
				visual={ <StyleVisual id={ style } /> }
				label={ __( 'Document style', 'cortext' ) }
				value={ styleLabel( style ) }
				onClick={ () => onOpen( 'style' ) }
			/>
			<SummaryRow
				visual={ <Icon icon={ globe } size={ 20 } /> }
				label={ __( 'Published pages', 'cortext' ) }
				value={
					published.mode === 'cortext'
						? __( 'Cortext', 'cortext' )
						: __( 'Your site', 'cortext' )
				}
				onClick={ () => onOpen( 'published' ) }
			/>
		</>
	);
}

function StyleScreen() {
	const { style, pickStyle } = useSiteSettings();
	if ( style === undefined ) {
		return null;
	}
	return (
		<StyleSection
			styles={ window.cortextBootstrap?.styles ?? [] }
			selected={ style }
			canPick
			onPick={ pickStyle }
		/>
	);
}

function PublishedScreen( { palettes } ) {
	const { published, setPublished } = useSiteSettings();
	if ( published === undefined ) {
		return null;
	}
	return (
		<PublishedSection
			value={ published }
			palettes={ palettes }
			onChange={ setPublished }
		/>
	);
}

// The Appearance view: an overview of every choice, each opening its own
// screen. The main area previews them as you go.
export default function AppearanceSidebar( { onBack } ) {
	const {
		lightPalette,
		darkPalette,
		interface: shell,
		setPalette,
		setPalettes,
		setInterface,
	} = useAppearance();
	const interfaces = window.cortextBootstrap?.interfaces ?? [];
	const currentInterface = interfaces.find( ( entry ) => entry.id === shell );
	const { palettes, style } = useAppearanceState();
	const canManage = canManageCortextSettings();
	const [ screen, setScreen ] = useState( 'overview' );
	const [ editing, setEditing ] = useState( null );
	const { createSuccessNotice, createErrorNotice } =
		useDispatch( noticesStore );

	// Leaving puts the main area back on what's saved.
	useEffect( () => closeAppearance, [] );

	const selected = { light: lightPalette, dark: darkPalette };

	const open = ( next ) => {
		// The overview and the site's screens show what's saved.
		if ( next !== 'palettes' && next !== 'edit' ) {
			updateAppearanceState( { previewScheme: null } );
		}
		setScreen( next );
	};

	const previewScheme = ( scheme ) => {
		if ( screen === 'palettes' ) {
			updateAppearanceState( { previewScheme: scheme } );
		}
	};

	const savePalette = async ( draft ) => {
		const entry = {
			id: draft.id,
			label: draft.name || __( 'Your palette', 'cortext' ),
			name: draft.name,
			family: '',
			scheme: draft.scheme,
			pair: '',
			swatches: [
				draft.surface,
				draft.sidebar,
				draft.text,
				draft.accent,
			],
			colors: {
				surface: draft.surface,
				sidebar: draft.sidebar,
				text: draft.text,
				accent: draft.accent,
			},
		};
		const current = getAppearanceState().palettes;
		const next = current.some( ( palette ) => palette.id === entry.id )
			? current.map( ( palette ) =>
					palette.id === entry.id ? entry : palette
			  )
			: [ ...current, entry ];
		await savePalettes( next );
		updateAppearanceState( { palettes: next } );
		setPalette( entry.id );
	};

	const deletePalette = async ( palette ) => {
		const before = getAppearanceState().palettes;
		const wasPicked = selected[ palette.scheme ] === palette.id;
		const next = before.filter( ( entry ) => entry.id !== palette.id );
		try {
			await savePalettes( next );
		} catch {
			createErrorNotice(
				__( 'Couldn’t delete the palette.', 'cortext' ),
				{ type: 'snackbar' }
			);
			return;
		}
		updateAppearanceState( { palettes: next } );
		if ( wasPicked ) {
			setPalette( DEFAULT_PALETTE[ palette.scheme ] );
		}
		createSuccessNotice(
			sprintf(
				/* translators: %s: palette name. */
				__( '“%s” deleted.', 'cortext' ),
				palette.label
			),
			{
				type: 'snackbar',
				actions: [
					{
						label: __( 'Undo', 'cortext' ),
						onClick: async () => {
							await savePalettes( before );
							updateAppearanceState( { palettes: before } );
							if ( wasPicked ) {
								setPalette( palette.id );
							}
						},
					},
				],
			}
		);
	};

	const titles = {
		overview: __( 'Appearance', 'cortext' ),
		palettes: __( 'Palette', 'cortext' ),
		interface: __( 'Interface', 'cortext' ),
		style: __( 'Document style', 'cortext' ),
		published: __( 'Published pages', 'cortext' ),
		edit: editing?.palette
			? __( 'Edit palette', 'cortext' )
			: __( 'New palette', 'cortext' ),
	};
	const backTo = {
		interface: 'overview',
		palettes: 'overview',
		style: 'overview',
		published: 'overview',
		edit: 'palettes',
	};

	const light = palettes.find( ( palette ) => palette.id === lightPalette );
	const dark = palettes.find( ( palette ) => palette.id === darkPalette );
	const paletteValue =
		light && dark && light.pair === dark.id
			? light.family
			: sprintf(
					/* translators: 1: light palette name, 2: dark palette name. */
					__( '%1$s and %2$s', 'cortext' ),
					light?.label ?? '',
					dark?.label ?? ''
			  );

	let content;
	if ( screen === 'palettes' ) {
		content = (
			<PaletteScreen
				palettes={ palettes }
				lightPalette={ lightPalette }
				darkPalette={ darkPalette }
				setPalette={ setPalette }
				setPalettes={ setPalettes }
				onPreviewScheme={ previewScheme }
				onNew={ ( scheme ) => {
					setEditing( { scheme } );
					setScreen( 'edit' );
				} }
				onEdit={ ( palette ) => {
					setEditing( { palette, scheme: palette.scheme } );
					setScreen( 'edit' );
				} }
			/>
		);
	} else if ( screen === 'edit' ) {
		content = (
			<PaletteEditor
				key={ editing?.palette?.id ?? 'new' }
				palette={ editing?.palette }
				scheme={ editing?.scheme }
				startFrom={ selected[ editing?.scheme ?? 'light' ] }
				onSave={ savePalette }
				onDelete={ deletePalette }
				onDone={ () => setScreen( 'palettes' ) }
			/>
		);
	} else if ( screen === 'interface' ) {
		content = (
			<InterfaceSection
				interfaces={ interfaces }
				selected={ shell }
				onPick={ setInterface }
			/>
		);
	} else if ( screen === 'style' ) {
		content = <StyleScreen />;
	} else if ( screen === 'published' ) {
		content = <PublishedScreen palettes={ palettes } />;
	} else {
		content = (
			<>
				<div className="cortext-appearance__group">
					<h3 className="cortext-appearance__group-title">
						{ __( 'For you', 'cortext' ) }
					</h3>
					<ColorSchemeControl />
					<SummaryRow
						visual={
							<span className="cortext-appearance__pair">
								{ light ? (
									<PaletteSwatches
										swatches={ light.swatches }
									/>
								) : null }
								{ dark ? (
									<PaletteSwatches
										swatches={ dark.swatches }
									/>
								) : null }
							</span>
						}
						label={ __( 'Palette', 'cortext' ) }
						value={ paletteValue }
						onClick={ () => open( 'palettes' ) }
					/>
					<SummaryRow
						visual={
							<InterfaceSpecimen entry={ currentInterface } />
						}
						label={ __( 'Interface', 'cortext' ) }
						value={ currentInterface?.label ?? '' }
						onClick={ () => open( 'interface' ) }
					/>
				</div>
				<div className="cortext-appearance__group cortext-appearance__group--site">
					<h3 className="cortext-appearance__group-title">
						{ __( 'For this site', 'cortext' ) }
					</h3>
					<p className="cortext-appearance__description">
						{ canManage
							? __(
									'These change documents everyone sees.',
									'cortext'
							  )
							: __(
									'Your site’s admins pick these.',
									'cortext'
							  ) }
					</p>
					{ canManage ? (
						<SiteRows onOpen={ open } />
					) : (
						<SummaryRow
							visual={ <StyleVisual id={ style } /> }
							label={ __( 'Document style', 'cortext' ) }
							value={ styleLabel( style ) }
						/>
					) }
				</div>
			</>
		);
	}

	return (
		<div className="cortext-appearance">
			<div className="cortext-appearance__header">
				<Button
					className="cortext-sidebar__quick-action cortext-sidebar__settings-back"
					label={
						screen === 'overview'
							? __( 'Back', 'cortext' )
							: titles[ backTo[ screen ] ]
					}
					onClick={
						screen === 'overview'
							? onBack
							: () => open( backTo[ screen ] )
					}
				>
					<Icon icon={ chevronLeft } size={ 16 } />
					<span>
						{ screen === 'overview'
							? __( 'Back', 'cortext' )
							: titles[ backTo[ screen ] ] }
					</span>
				</Button>
				<h2 className="cortext-appearance__heading">
					{ titles[ screen ] }
				</h2>
			</div>
			{ content }
		</div>
	);
}
