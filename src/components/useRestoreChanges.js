import { useSelect } from '@wordpress/data';
import { store as editorStore } from '@wordpress/editor';
import { useDocumentPropertiesContext } from './DocumentPropertiesContext';
import { propertyChange } from './RevisionChanges';
import { changedProperties } from './revisionPropertyChanges';
import { carriesRevisionMeta } from '../hooks/revisionProperties';
import { useRevisionControls } from '../hooks/useRevisions';

/**
 * The property values a restore would overwrite: what the row holds now
 * against what the selected revision holds. Empty for a revision saved before
 * properties were kept, which restores content only.
 *
 * @return {{changes: Array}} One `{ field, before, after }` or `{ field, note }`
 *                             per property, as `propertyChange()` gives them.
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
	if ( ! carriesRevisionMeta( currentRevision ) ) {
		return { changes: [] };
	}
	// The same sources, in the same order, as the values the row displays.
	const liveMeta = {
		...( editorMeta ?? {} ),
		...( properties?.fallbackRecord?.meta ?? {} ),
	};
	return {
		changes: changedProperties(
			fields,
			liveMeta,
			currentRevision.meta
		).map( ( { field } ) => ( {
			field,
			...propertyChange( field, liveMeta, currentRevision.meta ),
		} ) ),
	};
}
