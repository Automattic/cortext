import apiFetch from '@wordpress/api-fetch';
import { useDispatch } from '@wordpress/data';
import { useCallback, useEffect, useState } from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import { store as noticesStore } from '@wordpress/notices';

const VALUES = [ 'auto', 'light', 'dark' ];
const CHANGED_EVENT = 'cortext:color-scheme-changed';

// The pickers share a queue so fast changes reach the account in click order.
let pendingSave = Promise.resolve();

function resolveScheme( preference ) {
	if ( preference === 'light' || preference === 'dark' ) {
		return preference;
	}
	const mq =
		typeof window !== 'undefined' && window.matchMedia
			? window.matchMedia( '(prefers-color-scheme: dark)' )
			: null;
	return mq && mq.matches ? 'dark' : 'light';
}

function applyToRoot( resolved ) {
	const root = document.getElementById( 'cortext-root' );
	if ( root ) {
		root.setAttribute( 'data-theme', resolved );
	}
	// Mirror onto body so Popover portals (mounted on body, outside the
	// cortext-root subtree) can re-skin via `body[data-cortext-theme]`.
	if ( typeof document !== 'undefined' && document.body ) {
		document.body.setAttribute( 'data-cortext-theme', resolved );
	}
	// Put the canvas frame surface on html too. View-transition pseudos live
	// there and cannot see vars scoped to .cortext-root; without this, dark
	// mode flashes black through the transparent midpoint of the cross-fade.
	if ( typeof document !== 'undefined' && document.documentElement ) {
		document.documentElement.style.setProperty(
			'--cortext-canvas-frame-surface-root',
			resolved === 'dark' ? '#2a2a2a' : '#ffffff'
		);
	}
}

// Single source of truth for shell color scheme. The PHP bootstrap script
// (see Cortext\Theming\Preferences) stamps `data-theme` on the root before
// React mounts to avoid a flash; this hook takes over after mount and
// listens for system-preference changes while in 'auto'.
export default function useColorScheme() {
	const { createErrorNotice } = useDispatch( noticesStore );
	const [ preference, setPreferenceState ] = useState( () => {
		const seeded = window.cortextBootstrap?.colorScheme;
		return VALUES.includes( seeded ) ? seeded : 'auto';
	} );
	const [ resolved, setResolved ] = useState( () =>
		resolveScheme( preference )
	);

	useEffect( () => {
		const next = resolveScheme( preference );
		setResolved( next );
		applyToRoot( next );

		if ( preference !== 'auto' || ! window.matchMedia ) {
			return undefined;
		}
		const mq = window.matchMedia( '(prefers-color-scheme: dark)' );
		const onChange = () => {
			const scheme = resolveScheme( 'auto' );
			setResolved( scheme );
			applyToRoot( scheme );
		};
		mq.addEventListener( 'change', onChange );
		return () => mq.removeEventListener( 'change', onChange );
	}, [ preference ] );

	// Several pickers use this hook (the sidebar menu, the tour's welcome);
	// a pick in one moves them all.
	useEffect( () => {
		const onChanged = ( event ) => setPreferenceState( event.detail );
		window.addEventListener( CHANGED_EVENT, onChanged );
		return () => window.removeEventListener( CHANGED_EVENT, onChanged );
	}, [] );

	const setPreference = useCallback(
		( value ) => {
			if ( ! VALUES.includes( value ) ) {
				return;
			}
			if ( window.cortextBootstrap ) {
				window.cortextBootstrap.colorScheme = value;
			}
			setPreferenceState( value );
			window.dispatchEvent(
				new CustomEvent( CHANGED_EVENT, { detail: value } )
			);
			pendingSave = pendingSave
				.then( () =>
					apiFetch( {
						path: '/cortext/v1/color-scheme',
						method: 'PUT',
						data: { colorScheme: value },
					} )
				)
				.catch( () => {
					createErrorNotice(
						__( "Couldn't save the color scheme.", 'cortext' ),
						{ type: 'snackbar', id: 'cortext-color-scheme-save' }
					);
				} );
		},
		[ createErrorNotice ]
	);

	return {
		preference,
		resolved,
		setPreference,
	};
}
