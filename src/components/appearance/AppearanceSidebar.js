import apiFetch from '@wordpress/api-fetch';
import {
	Button,
	Icon,
	Navigator,
	useNavigator,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalItemGroup as ItemGroup,
} from '@wordpress/components';
import { store as coreStore, useEntityProp } from '@wordpress/core-data';
import { useDispatch } from '@wordpress/data';
import { useEffect, useRef, useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import { globe } from '@wordpress/icons';
import { store as noticesStore } from '@wordpress/notices';

import ColorSchemeControl from '../ColorSchemeControl';
import SidebarScreenHeader from '../SidebarScreenHeader';
import AppearanceThumbnail from './AppearanceThumbnail';
import ColorsScreen, {
	accentName,
	FamilySwatches,
	SlotScreen,
} from './ColorsScreen';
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
function SiteRows() {
	const { published } = useSiteSettings();
	if ( published === undefined ) {
		return null;
	}
	return (
		<ItemGroup isBordered>
			<SummaryRow
				path="/published"
				visual={ <Icon icon={ globe } size={ 20 } /> }
				label={ __( 'Published documents', 'cortext' ) }
				value={
					published.mode === 'cortext'
						? __( 'Like Cortext', 'cortext' )
						: __( 'Like your site', 'cortext' )
				}
			/>
		</ItemGroup>
	);
}

// The document style to write in, for each person, and what readers see.
function StyleScreen( { style, setStyle, canManage } ) {
	const { goTo } = useNavigator();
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
			onChangeReaders={ canManage ? () => goTo( '/published' ) : null }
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

// A screen: its title with the way back, then its content. The first
// screen's way back leaves Appearance.
function Screen( { title, onLeave, children } ) {
	const { goBack } = useNavigator();
	return (
		<div className="cortext-appearance__screen">
			<SidebarScreenHeader
				title={ title }
				onBack={ onLeave ?? ( () => goBack() ) }
			/>
			{ children }
		</div>
	);
}

// The light and dark palette screens preview their side; every other
// screen shows the scheme Cortext is in, but the editor, which previews
// the palette it edits.
function PreviewFollowsScreen() {
	const { location } = useNavigator();
	const side = location.path?.match( /^\/colors\/(light|dark)$/ )?.[ 1 ];
	const isEditor = location.path === '/colors/own/edit';
	useEffect( () => {
		if ( ! isEditor ) {
			updateAppearanceState( { previewScheme: side ?? null } );
		}
	}, [ side, isEditor ] );
	return null;
}

// What needs to move between screens from outside a navigation button.
function WithNavigator( { children } ) {
	return children( useNavigator() );
}

// The Appearance view: an overview of every choice, each opening its own
// screen, as in Global Styles. The main area previews them as you go.
// Everything is personal except the site's group at the end, which only
// admins see.
export default function AppearanceSidebar( { onBack } ) {
	const {
		lightPalette,
		darkPalette,
		preference,
		resolved,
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
	const [ editing, setEditing ] = useState( null );
	const { createSuccessNotice, createErrorNotice } =
		useDispatch( noticesStore );

	// Leaving puts the main area back on what's saved.
	useEffect( () => closeAppearance, [] );

	// Focus that moves after a click, as when a screen opens or closes,
	// shows no ring, which would read as something left selected; the
	// next key brings it back.
	const byPointer = useRef( false );
	const quietFocus = ( event ) => {
		const target = event.target;
		if ( ! byPointer.current || ! target.matches?.( 'button' ) ) {
			return;
		}
		target.setAttribute( 'data-quiet-focus', '' );
		const speak = () => target.removeAttribute( 'data-quiet-focus' );
		target.addEventListener( 'blur', speak, { once: true } );
		target.addEventListener( 'keydown', speak, { once: true } );
	};

	const selected = { light: lightPalette, dark: darkPalette };
	const paletteOf = ( id ) => resolvePalette( palettes, id );
	const shownSwatches = paletteOf( shown.palette )?.swatches;
	const shownPrimary = paletteOf( shown.palette )?.primary;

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

	return (
		<div
			className="cortext-appearance"
			onPointerDownCapture={ () => ( byPointer.current = true ) }
			onKeyDownCapture={ () => ( byPointer.current = false ) }
			onFocusCapture={ quietFocus }
		>
			<Navigator
				initialPath="/"
				className="cortext-appearance__navigator"
			>
				<PreviewFollowsScreen />
				<Navigator.Screen path="/">
					<Screen
						title={ __( 'Appearance', 'cortext' ) }
						onLeave={ onBack }
					>
						<p className="cortext-appearance__description">
							{ canManage
								? __(
										'Only you see these, except the site settings at the end.',
										'cortext'
								  )
								: __( 'Only you see these.', 'cortext' ) }
						</p>
						<ColorSchemeControl
							label={ __( 'Mode', 'cortext' ) }
							isShort
						/>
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
													entry.palettes[
														shown.scheme
													]
												)?.swatches
											}
											primary={
												paletteOf(
													entry.palettes[
														shown.scheme
													]
												)?.primary
											}
											tokens={
												interfaces.find(
													( item ) =>
														item.id ===
														entry.interface
												)?.tokens
											}
										/>
									),
									look: entry,
								} ) ) }
								selected={ look?.id }
								onPick={ ( option ) => setLook( option.look ) }
							/>
							<ItemGroup isBordered isSeparated>
								<SummaryRow
									path="/colors"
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
								/>
								<SummaryRow
									path="/interface"
									visual={
										<InterfaceSpecimen
											entry={ currentInterface }
											swatches={ shownSwatches }
											primary={ shownPrimary }
										/>
									}
									label={ __( 'Interface', 'cortext' ) }
									value={ currentInterface?.label ?? '' }
									isChanged={
										isCustomized && changed.interface
									}
								/>
								<SummaryRow
									path="/style"
									visual={ <StyleVisual id={ style } /> }
									label={ __( 'Document style', 'cortext' ) }
									value={ styleLabel( style ) }
									isChanged={ isCustomized && changed.style }
								/>
							</ItemGroup>
						</div>
						{ canManage ? (
							<div className="cortext-appearance__group cortext-appearance__group--site">
								<h3 className="cortext-appearance__title">
									{ __(
										'For everyone on this site',
										'cortext'
									) }
								</h3>
								<p className="cortext-appearance__description">
									{ __(
										'How readers see the documents you publish.',
										'cortext'
									) }
								</p>
								<SiteRows />
							</div>
						) : null }
					</Screen>
				</Navigator.Screen>
				<Navigator.Screen path="/colors">
					<Screen title={ __( 'Colors', 'cortext' ) }>
						<ColorsScreen
							palettes={ palettes }
							lightPalette={ lightPalette }
							darkPalette={ darkPalette }
							preference={ preference }
							resolved={ resolved }
							setPalette={ setPalette }
							setPalettes={ setPalettes }
							shownScheme={ shown.scheme }
						/>
					</Screen>
				</Navigator.Screen>
				{ [ 'light', 'dark' ].map( ( scheme ) => (
					<Navigator.Screen
						key={ scheme }
						path={ `/colors/${ scheme }` }
					>
						<Screen
							title={
								scheme === 'light'
									? __( 'Light palette', 'cortext' )
									: __( 'Dark palette', 'cortext' )
							}
						>
							<SlotScreen
								scheme={ scheme }
								palettes={ palettes }
								lightPalette={ lightPalette }
								darkPalette={ darkPalette }
								setPalette={ setPalette }
							/>
						</Screen>
					</Navigator.Screen>
				) ) }
				<Navigator.Screen path="/colors/own">
					<Screen title={ __( 'Your palettes', 'cortext' ) }>
						<WithNavigator>
							{ ( { goTo } ) => (
								<OwnPalettesScreen
									palettes={ palettes }
									lightPalette={ lightPalette }
									darkPalette={ darkPalette }
									onNew={ () => {
										setEditing( { scheme: shown.scheme } );
										goTo( '/colors/own/edit' );
									} }
									onEdit={ ( palette ) => {
										setEditing( {
											palette,
											scheme: palette.scheme,
										} );
										goTo( '/colors/own/edit' );
									} }
									onDuplicate={ duplicatePalette }
									onDelete={ deletePalette }
								/>
							) }
						</WithNavigator>
					</Screen>
				</Navigator.Screen>
				<Navigator.Screen path="/colors/own/edit">
					<Screen
						title={
							editing?.palette
								? __( 'Edit palette', 'cortext' )
								: __( 'New palette', 'cortext' )
						}
					>
						<WithNavigator>
							{ ( { goBack } ) => (
								<PaletteEditor
									key={ editing?.palette?.id ?? 'new' }
									palette={ editing?.palette }
									scheme={ editing?.scheme }
									startFrom={
										selected[ editing?.scheme ?? 'light' ]
									}
									onSave={ savePalette }
									onDelete={ deletePalette }
									onDone={ () => goBack() }
								/>
							) }
						</WithNavigator>
					</Screen>
				</Navigator.Screen>
				<Navigator.Screen path="/interface">
					<Screen title={ __( 'Interface', 'cortext' ) }>
						<InterfaceSection
							interfaces={ interfaces }
							swatches={ shownSwatches }
							primary={ shownPrimary }
							selected={ shell }
							onPick={ setInterface }
						/>
					</Screen>
				</Navigator.Screen>
				<Navigator.Screen path="/style">
					<Screen title={ __( 'Document style', 'cortext' ) }>
						<StyleScreen
							style={ style }
							setStyle={ setStyle }
							canManage={ canManage }
						/>
					</Screen>
				</Navigator.Screen>
				<Navigator.Screen path="/published">
					<Screen title={ __( 'Published documents', 'cortext' ) }>
						<PublishedScreen palettes={ palettes } />
					</Screen>
				</Navigator.Screen>
			</Navigator>
		</div>
	);
}
