import apiFetch from '@wordpress/api-fetch';
import {
	Button,
	Navigator,
	useNavigator,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalItemGroup as ItemGroup,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalToggleGroupControl as ToggleGroupControl,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalToggleGroupControlOption as ToggleGroupControlOption,
} from '@wordpress/components';
import { store as coreStore, useEntityProp } from '@wordpress/core-data';
import { useDispatch } from '@wordpress/data';
import { useEffect, useRef, useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import { store as noticesStore } from '@wordpress/notices';

import ColorSchemeControl from '../ColorSchemeControl';
import SidebarScreenHeader from '../SidebarScreenHeader';
import ColorsScreen, { accentName, FamilySwatches } from './ColorsScreen';
import InterfaceSection, { InterfaceSpecimen } from './InterfaceSection';
import LookTiles from './LookTiles';
import PaletteEditor, { newId } from './PaletteEditor';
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
import { matchLook, styleLabel, styleName } from '../../theming/looks';
import { resolvePalette } from '../../theming/variants';

import './AppearanceSidebar.scss';

const DEFAULT_PALETTE = { light: 'cortext-light', dark: 'cortext-dark' };
const DEFAULT_PUBLISHED = {
	mode: 'cortext',
	light: DEFAULT_PALETTE.light,
	dark: DEFAULT_PALETTE.dark,
};

export function closeAppearance() {
	updateAppearanceState( {
		isOpen: false,
		previewTarget: 'page',
		previewScheme: null,
		pickedScheme: null,
		previewPalettes: {},
		asPublished: false,
	} );
}

// What's stored for a palette of your own.
function stored( palette ) {
	return {
		id: palette.id,
		name: palette.name,
		scheme: palette.scheme,
		...palette.colors,
	};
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
// the Cortext look, its document style and palettes. Saved as soon as they
// change, in one request; only people who manage the site change them.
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
	if ( style === undefined || published === undefined ) {
		return { published: undefined };
	}
	// A value the schema doesn't accept comes back as null.
	const current = { ...( published ?? DEFAULT_PUBLISHED ), style };
	return {
		published: current,
		update: async ( { style: nextStyle, published: next } ) => {
			if ( nextStyle ) {
				setStyle( nextStyle );
			}
			if ( next ) {
				setPublished( {
					mode: current.mode,
					light: current.light,
					dark: current.dark,
					...next,
				} );
			}
			updateAppearanceState( {
				published: {
					...getAppearanceState().published,
					...next,
					...( nextStyle ? { style: nextStyle } : {} ),
				},
			} );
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
		},
	};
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
			onChangeReaders={
				canManage
					? () => {
							updateAppearanceState( { asPublished: true } );
							goTo( '/' );
					  }
					: null
			}
		/>
	);
}

// The colors published documents use: the same screen as yours, with the
// built-in palettes only.
function ReadersColorsScreen( { palettes, scheme } ) {
	const { published, update } = useSiteSettings();
	if ( ! published ) {
		return null;
	}
	const builtIn = palettes.filter( ( palette ) => ! palette.colors );
	const resolve = ( id ) => resolvePalette( builtIn, id );
	return (
		<ColorsScreen
			forReaders
			palettes={ builtIn }
			lightPalette={ published.light }
			darkPalette={ published.dark }
			preference="auto"
			resolved={ scheme }
			setPalette={ ( id ) => {
				const side = resolve( id )?.scheme;
				if ( side ) {
					update( { published: { [ side ]: id } } );
				}
			} }
			setPalettes={ ( light, dark ) =>
				update( { published: { light, dark } } )
			}
		/>
	);
}

function ReadersStyleScreen() {
	const { published, update } = useSiteSettings();
	if ( ! published ) {
		return null;
	}
	return (
		<StyleSection
			description={ __( 'How published documents read.', 'cortext' ) }
			styles={ window.cortextBootstrap?.styles ?? [] }
			selected={ published.style }
			onPick={ ( id ) => update( { style: id } ) }
		/>
	);
}

// The Readers tab. Admins change the site's settings, once they're in;
// everyone else may not read those, and the bootstrap tells them what
// readers see.
function ReadersTab( props ) {
	const { published } = useAppearanceState();
	if ( ! props.canManage ) {
		return <PublishedSection { ...props } published={ published } />;
	}
	return <ManagedReadersTab { ...props } />;
}

function ManagedReadersTab( props ) {
	const { published, update } = useSiteSettings();
	if ( ! published ) {
		return null;
	}
	return (
		<PublishedSection
			{ ...props }
			published={ published }
			onChange={ update }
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

// Each screen opens on the scheme Cortext is in; Colors then previews the
// side you change. The editor previews the palette it edits.
function PreviewFollowsScreen() {
	const { location } = useNavigator();
	useEffect( () => {
		if ( location.path !== '/colors/edit' ) {
			updateAppearanceState( {
				previewScheme: null,
				previewPalettes: {},
			} );
		}
	}, [ location.path ] );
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
	const { palettes, asPublished: forReaders } = useAppearanceState();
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
						<ToggleGroupControl
							className="cortext-appearance__audience"
							label={ __( 'Whose view', 'cortext' ) }
							hideLabelFromVision
							value={ forReaders ? 'readers' : 'you' }
							onChange={ ( audience ) =>
								updateAppearanceState( {
									asPublished: audience === 'readers',
								} )
							}
							isBlock
							__next40pxDefaultSize
							__nextHasNoMarginBottom
						>
							<ToggleGroupControlOption
								value="you"
								label={ __( 'You', 'cortext' ) }
							/>
							<ToggleGroupControlOption
								value="readers"
								label={ __( 'Readers', 'cortext' ) }
							/>
						</ToggleGroupControl>
						<p className="cortext-appearance__description">
							{ forReaders
								? __(
										'How people see the documents you publish. Changes apply to the whole site.',
										'cortext'
								  )
								: __(
										'How Cortext looks while you work. Only you see this.',
										'cortext'
								  ) }
						</p>
						{ forReaders ? (
							<ReadersTab
								canManage={ canManage }
								palettes={ palettes }
								looks={ looks }
								mine={ {
									light: lightPalette,
									dark: darkPalette,
									style,
								} }
								scheme={ shown.scheme }
							/>
						) : (
							<>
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
												onClick={ () =>
													setLook( look )
												}
											>
												{ sprintf(
													/* translators: %s: look name, like "Margin". */
													__(
														'Reset to %s',
														'cortext'
													),
													look.label
												) }
											</Button>
										) : null }
									</div>
									<LookTiles />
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
											isChanged={
												isCustomized && changed.colors
											}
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
											label={ __(
												'Interface',
												'cortext'
											) }
											value={ styleName(
												currentInterface
											) }
											isChanged={
												isCustomized &&
												changed.interface
											}
										/>
										<SummaryRow
											path="/style"
											visual={
												<StyleVisual id={ style } />
											}
											label={ __(
												'Document style',
												'cortext'
											) }
											value={ styleLabel( style ) }
											isChanged={
												isCustomized && changed.style
											}
										/>
									</ItemGroup>
								</div>
							</>
						) }
					</Screen>
				</Navigator.Screen>
				<Navigator.Screen path="/colors">
					<Screen title={ __( 'Colors', 'cortext' ) }>
						<WithNavigator>
							{ ( { goTo } ) => (
								<ColorsScreen
									palettes={ palettes }
									lightPalette={ lightPalette }
									darkPalette={ darkPalette }
									preference={ preference }
									resolved={ resolved }
									setPalette={ setPalette }
									setPalettes={ setPalettes }
									onNew={ () => {
										setEditing( { scheme: resolved } );
										goTo( '/colors/edit' );
									} }
									onEdit={ ( palette ) => {
										setEditing( {
											palette,
											scheme: palette.scheme,
										} );
										goTo( '/colors/edit' );
									} }
									onDuplicate={ duplicatePalette }
									onDelete={ deletePalette }
								/>
							) }
						</WithNavigator>
					</Screen>
				</Navigator.Screen>
				<Navigator.Screen path="/colors/edit">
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
									startFrom={ selected }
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
				<Navigator.Screen path="/readers/colors">
					<Screen title={ __( 'Colors for readers', 'cortext' ) }>
						<ReadersColorsScreen
							palettes={ palettes }
							scheme={ shown.scheme }
						/>
					</Screen>
				</Navigator.Screen>
				<Navigator.Screen path="/readers/style">
					<Screen
						title={ __( 'Document style for readers', 'cortext' ) }
					>
						<ReadersStyleScreen />
					</Screen>
				</Navigator.Screen>
			</Navigator>
		</div>
	);
}
