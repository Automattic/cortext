import { useNavigate } from '@tanstack/react-router';
import { useEffect, useState } from '@wordpress/element';

import { SETTINGS_URI } from '../../router/useResolveEntity';
import {
	updateAppearanceState,
	useAppearanceState,
} from '../../theming/appearanceStore';
import AppPreview from '../app-preview/AppPreview';
import AppearancePreview from './AppearancePreview';
import AppearanceSidebar, { APPEARANCE_TITLE_ID } from './AppearanceSidebar';

const TEXT_FIELD =
	'input:not([type="radio"]):not([type="checkbox"]), textarea, select';

/**
 * Appearance: the choices, with the app beside them as their preview.
 *
 * @param {Object} props
 * @param {Object} props.canvasRef Ref to the main area.
 */
export default function Appearance( { canvasRef } ) {
	const { isOpen } = useAppearanceState();
	return isOpen ? <OpenAppearance canvasRef={ canvasRef } /> : null;
}

function OpenAppearance( { canvasRef } ) {
	const { isFromSettings } = useAppearanceState();
	const navigate = useNavigate();
	const [ isLeaving, setIsLeaving ] = useState( false );

	// Every pick is already saved, so only the preview goes, and the app grows
	// into what it will be. Settings opens again over the page that was
	// previewed, its own way back.
	const leave = () => {
		if ( isLeaving ) {
			return;
		}
		setIsLeaving( true );
		updateAppearanceState( {
			previewScheme: null,
			pickedScheme: null,
			previewPalettes: {},
			asPublished: false,
		} );
		if ( isFromSettings ) {
			navigate( { to: '/$', params: { _splat: SETTINGS_URI } } );
		}
	};

	// What opened it can be gone by now, as Settings or a phone's sidebar is.
	useEffect( () => {
		const canvas = canvasRef.current;
		return () => {
			const { activeElement, body } = canvas.ownerDocument;
			if ( activeElement === body ) {
				canvas.focus( { preventScroll: true } );
			}
		};
	}, [ canvasRef ] );

	return (
		<AppPreview
			name="appearance"
			labelledBy={ APPEARANCE_TITLE_ID }
			bar={ <AppearancePreview /> }
			isEntering
			isLeaving={ isLeaving }
			onClose={ () => {
				// Escape in a field is about what's being written.
				if (
					! canvasRef.current.ownerDocument.activeElement.matches(
						TEXT_FIELD
					)
				) {
					leave();
				}
			} }
			onLeft={ () => updateAppearanceState( { isOpen: false } ) }
		>
			<AppearanceSidebar onBack={ leave } isLeaving={ isLeaving } />
		</AppPreview>
	);
}
