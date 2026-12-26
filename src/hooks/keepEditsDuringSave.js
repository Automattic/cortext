import { store as blockEditorStore } from '@wordpress/block-editor';
import { store as coreDataStore } from '@wordpress/core-data';
import { store as editorStore } from '@wordpress/editor';

// tech-debt.md#td-undo-during-save: Core Data drops an edit that matches the
// last saved value. Undo a change while it's being saved and that's still the
// old value, so nothing holds it, and the response brings the change back.
//
// Call it right after `savePost()`. Until the returned function is called, it
// watches for the response and puts back whatever the person changed since the
// save started. It does so before the editor redraws, so the change never
// shows again.
export default function keepEditsDuringSave( registry ) {
	const core = registry.select( coreDataStore );
	const editor = registry.select( editorStore );
	const post = [
		'postType',
		editor.getCurrentPostType(),
		editor.getCurrentPostId(),
	];
	const sentFields = Object.keys(
		core.getEntityRecordNonTransientEdits( ...post ) ?? {}
	);
	const sent = core.getEditedEntityRecord( ...post );
	let saved = core.getRawEntityRecord( ...post );
	let edited = sent;

	return registry.subscribe( () => {
		const current = core.getEditedEntityRecord( ...post );
		const currentSaved = core.getRawEntityRecord( ...post );
		if ( currentSaved === saved ) {
			edited = current;
			return;
		}
		saved = currentSaved;
		const lost = sentFields.filter(
			( field ) =>
				edited[ field ] !== sent[ field ] &&
				edited[ field ] !== current[ field ]
		);
		if ( ! lost.length ) {
			return;
		}
		const edits = Object.fromEntries(
			lost.map( ( field ) => [ field, edited[ field ] ] )
		);
		if ( edits.content !== undefined ) {
			// The same blocks, so the selection and the cursor stay.
			edits.blocks = registry.select( blockEditorStore ).getBlocks();
		}
		registry
			.dispatch( coreDataStore )
			.editEntityRecord( ...post, edits, { undoIgnore: true } );
	}, coreDataStore );
}
