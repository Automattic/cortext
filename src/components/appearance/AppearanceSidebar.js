import apiFetch from '@wordpress/api-fetch';
import { Button, Icon } from '@wordpress/components';
import { store as coreStore, useEntityProp } from '@wordpress/core-data';
import { useDispatch } from '@wordpress/data';
import { useEffect, useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import { chevronLeft, globe } from '@wordpress/icons';
import { store as noticesStore } from '@wordpress/notices';

import ColorSchemeControl from '../ColorSchemeControl';
import AppearanceThumbnail from './AppearanceThumbnail';
import ColorsScreen, { accentName, FamilySwatches } from './ColorsScreen';
import InterfaceSection, { InterfaceSpecimen } from './InterfaceSection';
import OwnPalettesScreen from './OwnPalettesScreen';
import PaletteEditor, { newId } from './PaletteEditor';
import PublishedSection from './PublishedSection';
import StyleSection from './StyleSection';
import SummaryRow from './SummaryRow';
import TileGroup from './TileGroup';
import useAppearance from '../../hooks/useAppearance';
import { canManageCortextSettings } from '../../settings';
import {
	getAppearanceState,
	updateAppearanceState,
	useAppearanceState,
} from '../../theming/appearanceStore';
import { matchLook } from '../../theming/looks';
import { resolvePalette } from '../../theming/variants';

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
		asPublished: false,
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

// How readers see published documents: the site's look for them and, with
// the Cortext look, their document style. Saved as soon as they change;
// only people who manage the site get these.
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
			updateAppearanceState( {
				published: { ...getAppearanceState().published, style: id },
			} );
			save();
		},
		setPublished: ( next ) => {
			setPublished( next );
			updateAppearanceState( {
				published: { ...getAppearanceState().published, ...next },
			} );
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

// The overview's row for the site's setting.
function SiteRows( { onOpen } ) {
	const { published } = useSiteSettings();
	if ( published === undefined ) {
		return null;
	}
	return (
		<>
			<SummaryRow
				visual={ <Icon icon={ globe } size={ 20 } /> }
				label={ __( 'Published documents', 'cortext' ) }
				value={
					published.mode === 'cortext'
						? __( 'Like Cortext', 'cortext' )
						: __( 'Like your site', 'cortext' )
				}
				onClick={ () => onOpen( 'published' ) }
			/>
		</>
	);
}

// The document style to write in, for each person, and what readers see.
function StyleScreen( { style, setStyle, canManage, onOpen } ) {
	const { published } = useAppearanceState();
	let readers = __( 'Readers see your WordPress theme.', 'cortext' );
	if ( published?.mode === 'cortext' ) {
		readers = sprintf(
			/* translators: %s: document style name, like "Editorial". */
			__( 'Readers see %s.', 'cortext' ),
			styleLabel( published.style )
		);
	}
	return (
		<StyleSection
			styles={ window.cortextBootstrap?.styles ?? [] }
			selected={ style }
			onPick={ setStyle }
			readers={ readers }
			onChangeReaders={ canManage ? () => onOpen( 'published' ) : null }
		/>
	);
}

function PublishedScreen( { palettes } ) {
	const { style, published, pickStyle, setPublished } = useSiteSettings();
	if ( style === undefined || published === undefined ) {
		return null;
	}
	return (
		<PublishedSection
			value={ published }
			style={ style }
			styles={ window.cortextBootstrap?.styles ?? [] }
			palettes={ palettes }
			onPickStyle={ pickStyle }
			onChange={ setPublished }
		/>
	);
}

// A look's color variants, like Cortext's Gray and Navy, as small round
// swatches under its tile, half light and half dark. Picking one keeps the
// look.
function LookVariants( {
	look,
	paletteOf,
	lightPalette,
	darkPalette,
	onPick,
} ) {
	return (
		<fieldset className="cortext-appearance__variants">
			<legend className="screen-reader-text">
				{ sprintf(
					/* translators: %s: look name, like "Cortext". */
					__( '%s colors', 'cortext' ),
					look.label
				) }
			</legend>
			{ look.variants.map( ( variant ) => {
				const light = paletteOf( variant.palettes.light );
				const dark = paletteOf( variant.palettes.dark );
				const id = `cortext-variant-${ variant.palettes.light }`;
				const isSelected =
					variant.palettes.light === lightPalette &&
					variant.palettes.dark === darkPalette;
				return light && dark ? (
					<span key={ id } className="cortext-appearance__variant">
						<input
							id={ id }
							type="radio"
							name={ `cortext-variant-${ look.id }` }
							className="cortext-appearance__radio"
							checked={ isSelected }
							onChange={ () =>
								onPick(
									variant.palettes.light,
									variant.palettes.dark
								)
							}
						/>
						<label htmlFor={ id } title={ variant.label }>
							<span
								className="cortext-appearance__variant-swatch"
								aria-hidden="true"
								style={ {
									'--variant-light': light.swatches[ 0 ],
									'--variant-dark': dark.swatches[ 0 ],
									'--variant-accent': light.swatches[ 3 ],
								} }
							/>
							<span className="screen-reader-text">
								{ variant.label }
							</span>
						</label>
					</span>
				) : null;
			} ) }
		</fieldset>
	);
}

// The Appearance view: an overview of every choice, each opening its own
// screen. The main area previews them as you go. Everything is personal
// except the site's group at the end, which only admins see.
export default function AppearanceSidebar( { onBack } ) {
	const {
		lightPalette,
		darkPalette,
		preference,
		interface: shell,
		style,
		shown,
		setPalette,
		setPalettes,
		setInterface,
		setStyle,
		setLook,
	} = useAppearance();
	const interfaces = window.cortextBootstrap?.interfaces ?? [];
	const looks = window.cortextBootstrap?.looks ?? [];
	const currentInterface = interfaces.find( ( entry ) => entry.id === shell );
	const { palettes } = useAppearanceState();
	const canManage = canManageCortextSettings();
	const [ screen, setScreen ] = useState( 'overview' );
	const [ editing, setEditing ] = useState( null );
	const { createSuccessNotice, createErrorNotice } =
		useDispatch( noticesStore );

	// Leaving puts the main area back on what's saved.
	useEffect( () => closeAppearance, [] );

	const selected = { light: lightPalette, dark: darkPalette };
	const paletteOf = ( id ) => resolvePalette( palettes, id );
	const shownSwatches = paletteOf( shown.palette )?.swatches;
	const shownPrimary = paletteOf( shown.palette )?.primary;

	const open = ( next ) => {
		// Screens other than the palettes' show the scheme Cortext is in.
		if ( ! [ 'colors', 'own', 'edit' ].includes( next ) ) {
			updateAppearanceState( { previewScheme: null } );
		}
		setScreen( next );
	};

	const previewScheme = ( scheme ) =>
		updateAppearanceState( { previewScheme: scheme } );

	const putPalette = async ( entry ) => {
		const current = getAppearanceState().palettes;
		const next = current.some( ( palette ) => palette.id === entry.id )
			? current.map( ( palette ) =>
					palette.id === entry.id ? entry : palette
			  )
			: [ ...current, entry ];
		await savePalettes( next );
		updateAppearanceState( { palettes: next } );
	};

	const ownEntry = ( draft ) => ( {
		id: draft.id,
		label: draft.name || __( 'Your palette', 'cortext' ),
		name: draft.name,
		family: '',
		group: '',
		official: '',
		scheme: draft.scheme,
		pair: '',
		swatches: [ draft.surface, draft.sidebar, draft.text, draft.accent ],
		colors: {
			surface: draft.surface,
			sidebar: draft.sidebar,
			text: draft.text,
			accent: draft.accent,
		},
	} );

	const savePalette = async ( draft ) => {
		const entry = ownEntry( draft );
		await putPalette( entry );
		setPalette( entry.id );
	};

	const duplicatePalette = async ( palette ) => {
		const name = sprintf(
			/* translators: %s: palette name. */
			__( '%s copy', 'cortext' ),
			palette.label
		);
		try {
			await putPalette(
				ownEntry( {
					...palette.colors,
					id: newId(),
					name,
					scheme: palette.scheme,
				} )
			);
		} catch {
			createErrorNotice(
				__( 'Couldn’t duplicate the palette.', 'cortext' ),
				{ type: 'snackbar' }
			);
		}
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
		colors: __( 'Colors', 'cortext' ),
		own: __( 'Your palettes', 'cortext' ),
		interface: __( 'Interface', 'cortext' ),
		style: __( 'Document style', 'cortext' ),
		published: __( 'Published documents', 'cortext' ),
		edit: editing?.palette
			? __( 'Edit palette', 'cortext' )
			: __( 'New palette', 'cortext' ),
	};
	const backTo = {
		colors: 'overview',
		own: 'colors',
		edit: 'own',
		interface: 'overview',
		style: 'overview',
		published: 'overview',
	};

	const light = paletteOf( lightPalette );
	const dark = paletteOf( darkPalette );
	const { look, isCustomized, changed } = matchLook( looks, {
		lightPalette,
		darkPalette,
		shell,
		style,
	} );
	const isFamily = light && dark && light.pair === ( dark.base ?? dark.id );
	// "Cortext · Cyan": the family and its accent, when it has a name.
	const colorsValue = isFamily
		? [ light.family, accentName( light ) ].filter( Boolean ).join( ' · ' )
		: __( 'Mixed', 'cortext' );

	let content;
	if ( screen === 'colors' ) {
		content = (
			<ColorsScreen
				palettes={ palettes }
				lightPalette={ lightPalette }
				darkPalette={ darkPalette }
				preference={ preference }
				setPalette={ setPalette }
				setPalettes={ setPalettes }
				onPreviewScheme={ previewScheme }
				shownScheme={ shown.scheme }
				onOpen={ open }
			/>
		);
	} else if ( screen === 'own' ) {
		content = (
			<OwnPalettesScreen
				palettes={ palettes }
				lightPalette={ lightPalette }
				darkPalette={ darkPalette }
				onNew={ () => {
					setEditing( { scheme: shown.scheme } );
					setScreen( 'edit' );
				} }
				onEdit={ ( palette ) => {
					setEditing( { palette, scheme: palette.scheme } );
					setScreen( 'edit' );
				} }
				onDuplicate={ duplicatePalette }
				onDelete={ deletePalette }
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
				onDone={ () => setScreen( 'own' ) }
			/>
		);
	} else if ( screen === 'interface' ) {
		content = (
			<InterfaceSection
				interfaces={ interfaces }
				looks={ looks }
				swatches={ shownSwatches }
				primary={ shownPrimary }
				selected={ shell }
				onPick={ setInterface }
			/>
		);
	} else if ( screen === 'style' ) {
		content = (
			<StyleScreen
				style={ style }
				setStyle={ setStyle }
				canManage={ canManage }
				onOpen={ open }
			/>
		);
	} else if ( screen === 'published' ) {
		content = <PublishedScreen palettes={ palettes } />;
	} else {
		content = (
			<>
				<p className="cortext-appearance__description">
					{ canManage
						? __(
								'Only you see these, except the site settings at the end.',
								'cortext'
						  )
						: __( 'Only you see these.', 'cortext' ) }
				</p>
				<ColorSchemeControl />
				<div className="cortext-appearance__section">
					<div className="cortext-appearance__title-row">
						<h3 className="cortext-appearance__title">
							{ __( 'Look', 'cortext' ) }
						</h3>
						{ look && isCustomized ? (
							<Button
								variant="link"
								onClick={ () => setLook( look ) }
							>
								{ sprintf(
									/* translators: %s: look name, like "Margin". */
									__( 'Reset to %s', 'cortext' ),
									look.label
								) }
							</Button>
						) : null }
					</div>
					<TileGroup
						name="look"
						legend={ __( 'Look', 'cortext' ) }
						options={ looks.map( ( entry ) => ( {
							id: entry.id,
							label: entry.label,
							note: isCustomized
								? __( 'Customized', 'cortext' )
								: '',
							thumbnail: (
								<AppearanceThumbnail
									swatches={
										paletteOf(
											entry.palettes[ shown.scheme ]
										)?.swatches
									}
									primary={
										paletteOf(
											entry.palettes[ shown.scheme ]
										)?.primary
									}
									tokens={
										interfaces.find(
											( item ) =>
												item.id === entry.interface
										)?.tokens
									}
								/>
							),
							look: entry,
							below: entry.variants ? (
								<LookVariants
									look={ entry }
									paletteOf={ paletteOf }
									lightPalette={ lightPalette }
									darkPalette={ darkPalette }
									onPick={ setPalettes }
								/>
							) : null,
						} ) ) }
						selected={ look?.id }
						onPick={ ( option ) => setLook( option.look ) }
					/>
					<div className="cortext-appearance__layers">
						<SummaryRow
							visual={
								light && dark ? (
									<FamilySwatches
										light={ light }
										dark={ dark }
									/>
								) : null
							}
							label={ __( 'Colors', 'cortext' ) }
							value={ colorsValue }
							isChanged={ isCustomized && changed.colors }
							onClick={ () => open( 'colors' ) }
						/>
						<SummaryRow
							visual={
								<InterfaceSpecimen
									entry={ currentInterface }
									swatches={ shownSwatches }
									primary={ shownPrimary }
								/>
							}
							label={ __( 'Interface', 'cortext' ) }
							value={ currentInterface?.label ?? '' }
							isChanged={ isCustomized && changed.interface }
							onClick={ () => open( 'interface' ) }
						/>
						<SummaryRow
							visual={ <StyleVisual id={ style } /> }
							label={ __( 'Document style', 'cortext' ) }
							value={ styleLabel( style ) }
							isChanged={ isCustomized && changed.style }
							onClick={ () => open( 'style' ) }
						/>
					</div>
				</div>
				{ canManage ? (
					<div className="cortext-appearance__group cortext-appearance__group--site">
						<h3 className="cortext-appearance__title">
							{ __( 'For everyone on this site', 'cortext' ) }
						</h3>
						<p className="cortext-appearance__description">
							{ __(
								'How readers see the documents you publish.',
								'cortext'
							) }
						</p>
						<SiteRows onOpen={ open } />
					</div>
				) : null }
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
