import { useSelect } from '@wordpress/data';
import { store as editorStore } from '@wordpress/editor';

import { selectRowPropertyFields } from '../utils/rowPropertyFields';

// Loads the open row's properties as soon as the editor opens. Core caches
// the bindings picker's field list without watching the stores it reads, so
// a picker opened before the fields load would stay empty.
export default function PropertyBindingsFields() {
	useSelect( ( select ) => {
		const { getCurrentPostId, getCurrentPostType } = select( editorStore );
		const postId = getCurrentPostId();
		return postId
			? selectRowPropertyFields( select, postId, getCurrentPostType() )
			: null;
	}, [] );
	return null;
}
