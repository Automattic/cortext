import apiFetch from '@wordpress/api-fetch';
import {
	CheckboxControl,
	ExternalLink,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalHeading as Heading,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalText as Text,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalVStack as VStack,
} from '@wordpress/components';
import { useDispatch } from '@wordpress/data';
import { __ } from '@wordpress/i18n';
import { store as noticesStore } from '@wordpress/notices';

import { setOpenStreetMap, useOpenStreetMap } from '../openStreetMap';

// Same look as the Experiments pane.
import './ExperimentsPane.scss';

const PRIVACY_URL = 'https://osmfoundation.org/wiki/Privacy_Policy';

// Saves the choice for the site, and puts it back if the save fails.
function useSaveOpenStreetMap() {
	const { createErrorNotice } = useDispatch( noticesStore );
	return async ( enabled ) => {
		setOpenStreetMap( enabled );
		try {
			await apiFetch( {
				path: '/cortext/v1/openstreetmap',
				method: 'PUT',
				data: { enabled },
			} );
		} catch {
			setOpenStreetMap( ! enabled );
			createErrorNotice( __( "Couldn't save that change.", 'cortext' ), {
				id: 'cortext-openstreetmap-failed',
				type: 'snackbar',
			} );
		}
	};
}

export default function MapsPane() {
	const enabled = useOpenStreetMap();
	const save = useSaveOpenStreetMap();
	return (
		<div className="cortext-experiments-pane">
			<VStack spacing={ 2 }>
				<Heading level={ 2 }>{ __( 'Maps', 'cortext' ) }</Heading>
				<Text
					className="cortext-experiments-pane__description"
					variant="muted"
				>
					{ __(
						'OpenStreetMap finds places by name or address. With it off, people can still type an address and coordinates. This choice covers the whole site.',
						'cortext'
					) }
				</Text>
			</VStack>
			<CheckboxControl
				label={ __( 'Look places up on OpenStreetMap', 'cortext' ) }
				help={
					<>
						{ __(
							'When someone presses Enter in a Place property, their browser sends OpenStreetMap the text they typed, their IP address, and this site’s address and language.',
							'cortext'
						) }{ ' ' }
						<ExternalLink href={ PRIVACY_URL }>
							{ __(
								'OpenStreetMap’s privacy policy',
								'cortext'
							) }
						</ExternalLink>
					</>
				}
				checked={ enabled }
				onChange={ save }
				__nextHasNoMarginBottom
			/>
		</div>
	);
}
