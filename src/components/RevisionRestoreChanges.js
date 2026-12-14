import { useSelect } from '@wordpress/data';
import { store as editorStore } from '@wordpress/editor';
import { __ } from '@wordpress/i18n';

import { useDocumentPropertiesContext } from './DocumentPropertiesContext';
import { changedProperties } from './revisionPropertyChanges';
import { useRevisionControls } from '../hooks/useRevisions';

function stringifyValue( value ) {
	if ( value === null || value === undefined || value === '' ) {
		return '';
	}
	if ( typeof value === 'boolean' ) {
		return value ? __( 'Yes', 'cortext' ) : __( 'No', 'cortext' );
	}
	if ( typeof value === 'object' ) {
		return JSON.stringify( value );
	}
	return String( value );
}

// A property's stored values as plain text, for the restore confirmation.
export function displayValues( values, field ) {
	if ( ! Array.isArray( values ) || values.length === 0 ) {
		return __( 'Empty', 'cortext' );
	}
	if ( field?.cortextFieldType === 'checkbox' ) {
		return stringifyValue(
			[ true, '1', 1, 'true', 'yes', 'on' ].includes( values[ 0 ] )
		);
	}
	return (
		values
			.map( stringifyValue )
			.filter( ( value ) => value !== '' )
			.join( ', ' ) || __( 'Empty', 'cortext' )
	);
}

/**
 * The property values a restore would overwrite: what the row holds now
 * against what the selected revision holds. Empty for a revision saved before
 * properties were kept, which restores content only.
 *
 * @return {{changes: Array}} The changes.
 */
export function useRestoreChanges() {
	const properties = useDocumentPropertiesContext();
	const { currentRevision } = useRevisionControls();
	const editorMeta = useSelect(
		( select ) => select( editorStore ).getEditedPostAttribute( 'meta' ),
		[]
	);
	const fields = Array.isArray( properties?.fields ) ? properties.fields : [];
	if ( fields.length === 0 || ! currentRevision ) {
		return { changes: [] };
	}
	if ( currentRevision.cortext_carries_meta === false ) {
		return { changes: [] };
	}
	// The same sources, in the same order, as the values the row displays.
	const liveMeta = {
		...( editorMeta ?? {} ),
		...( properties?.fallbackRecord?.meta ?? {} ),
	};
	return {
		changes: changedProperties( fields, liveMeta, currentRevision.meta ),
	};
}
