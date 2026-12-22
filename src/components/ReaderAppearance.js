import { Button } from '@wordpress/components';
import { useEffect, useRef, useState } from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import { styles } from '@wordpress/icons';

import AppearanceThumbnail from './appearance/AppearanceThumbnail';
import TileGroup from './appearance/TileGroup';
import { ColorSchemeToggle } from './ColorSchemeControl';
import { applyAppearance } from '../hooks/useAppearance';

// SiteAppearance::READER_STORAGE_KEY, which its pre-paint script reads.
const STORAGE_KEY = 'cortext.readerAppearance';

function readPick() {
	try {
		return JSON.parse( window.localStorage.getItem( STORAGE_KEY ) ) ?? {};
	} catch {
		return {};
	}
}

function savePick( pick ) {
	try {
		window.localStorage.setItem( STORAGE_KEY, JSON.stringify( pick ) );
	} catch {
		// Storage denied: the pick lasts until the page closes.
	}
}

const darkQuery = '(prefers-color-scheme: dark)';
// WordPress's medium breakpoint, as wp-admin's.
const wideQuery = '(min-width: 782px)';

function useSystemScheme() {
	const [ scheme, setScheme ] = useState( () =>
		window.matchMedia( darkQuery ).matches ? 'dark' : 'light'
	);
	useEffect( () => {
		const query = window.matchMedia( darkQuery );
		const onChange = ( event ) =>
			setScheme( event.matches ? 'dark' : 'light' );
		query.addEventListener( 'change', onChange );
		return () => query.removeEventListener( 'change', onChange );
	}, [] );
	return scheme;
}

// The picker readers of a published document get when the site turns it
// on (SiteAppearance): light or dark, and a look, kept in their browser,
// with a word on what else Cortext has.
// It's the app's own scheme control and look tiles, without the account.
// Each tile shows the look's style font, since the interface around
// documents doesn't reach readers.
export default function ReaderAppearance( { data } ) {
	const { site, looks, palettes, fonts } = data;
	const [ pick, setPick ] = useState( readPick );
	const system = useSystemScheme();
	const preference = [ 'light', 'dark' ].includes( pick.scheme )
		? pick.scheme
		: 'auto';
	const scheme = preference === 'auto' ? system : preference;
	const look = looks.find( ( entry ) => entry.id === pick.look ) ?? site;
	// Open from the start where there's room for it, until the reader
	// closes it; clicking the page leaves it open.
	const [ isOpen, setOpen ] = useState(
		() => ! pick.closed && window.matchMedia( wideQuery ).matches
	);
	const toggleRef = useRef();
	const panelRef = useRef();

	useEffect( () => {
		applyAppearance( document, {
			palette: look.palettes[ scheme ],
			scheme,
			style: look.style,
		} );
	}, [ look, scheme ] );

	const update = ( next ) => {
		const merged = { ...pick, ...next };
		setPick( merged );
		savePick( merged );
	};

	const open = () => {
		setOpen( true );
		update( { closed: undefined } );
	};

	// The site's look leads when it isn't one of the looks.
	const options = ( site.id === 'site' ? [ site, ...looks ] : looks ).map(
		( entry ) => {
			const palette = palettes[ entry.palettes[ scheme ] ];
			return {
				id: entry.id,
				label: entry.label,
				thumbnail: (
					<AppearanceThumbnail
						swatches={ palette?.swatches }
						primary={ palette?.primary }
						tokens={ {
							'title-font-family': fonts[ entry.style ],
						} }
					/>
				),
			};
		}
	);

	const close = () => {
		setOpen( false );
		update( { closed: true } );
		toggleRef.current?.focus();
	};

	// Escape closes it from anywhere inside.
	useEffect( () => {
		const panel = panelRef.current;
		if ( ! panel ) {
			return undefined;
		}
		const onKeyDown = ( event ) => {
			if ( event.key === 'Escape' ) {
				close();
			}
		};
		panel.addEventListener( 'keydown', onKeyDown );
		return () => panel.removeEventListener( 'keydown', onKeyDown );
	} );

	return (
		<>
			{ isOpen ? (
				<section
					id="cortext-reader-appearance-panel"
					className="cortext-appearance cortext-reader-appearance__panel"
					aria-label={ __( 'Appearance', 'cortext' ) }
					ref={ panelRef }
				>
					<ColorSchemeToggle
						label={ __( 'Mode', 'cortext' ) }
						isShort
						value={ preference }
						onChange={ ( value ) =>
							update( {
								scheme: value === 'auto' ? undefined : value,
							} )
						}
					/>
					<div className="cortext-appearance__section">
						<h3 className="cortext-appearance__title">
							{ __( 'Look', 'cortext' ) }
						</h3>
						<TileGroup
							name="reader-look"
							legend={ __( 'Look', 'cortext' ) }
							options={ options }
							selected={ look.id }
							onPick={ ( option ) =>
								update( {
									look:
										option.id === site.id
											? undefined
											: option.id,
								} )
							}
						/>
						<p className="cortext-appearance__description">
							{ __(
								'Only you see this, on this device.',
								'cortext'
							) }
						</p>
					</div>
					<p className="cortext-reader-appearance__more">
						{ __(
							'Cortext has more where these came from: dozens of palettes, each with its accents and versions, document styles, and palettes of your own.',
							'cortext'
						) }{ ' ' }
						<a href="https://cortext.digital/">
							{ __( 'Get Cortext', 'cortext' ) }
						</a>
					</p>
				</section>
			) : null }
			<Button
				ref={ toggleRef }
				className="cortext-reader-appearance__toggle"
				icon={ styles }
				onClick={ () => ( isOpen ? close() : open() ) }
				aria-expanded={ isOpen }
				aria-controls={
					isOpen ? 'cortext-reader-appearance-panel' : undefined
				}
			>
				{ __( 'Appearance', 'cortext' ) }
			</Button>
		</>
	);
}
