import { Button, Dropdown } from '@wordpress/components';
import { useEffect, useState } from '@wordpress/element';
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
// on (SiteAppearance): light or dark, and a look, kept in their browser.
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

	return (
		<Dropdown
			className="cortext-reader-appearance__dropdown"
			contentClassName="cortext-reader-appearance__popover"
			popoverProps={ { placement: 'top-end' } }
			renderToggle={ ( { isOpen, onToggle } ) => (
				<Button
					className="cortext-reader-appearance__toggle"
					icon={ styles }
					onClick={ onToggle }
					aria-expanded={ isOpen }
				>
					{ __( 'Appearance', 'cortext' ) }
				</Button>
			) }
			renderContent={ () => (
				<div className="cortext-appearance cortext-reader-appearance__panel">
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
					</div>
					<p className="cortext-appearance__description">
						{ __(
							'Only you see this, on this device.',
							'cortext'
						) }
					</p>
				</div>
			) }
		/>
	);
}
