// On a phone, a version that changed the title marks it in the document, as
// the editor marks the text: History's bar goes from one change to the next,
// and the title is one of them.
import { useBlockProps } from '@wordpress/block-editor';
import { createHigherOrderComponent } from '@wordpress/compose';
import { addFilter } from '@wordpress/hooks';

import usePhoneScreen from '../hooks/usePhoneScreen';
import { useRevisionedDocumentIdentity } from '../hooks/useRevisions';
import { changedWords } from '../utils/changedWords';

function ChangedTitle( { before, after } ) {
	const blockProps = useBlockProps( { className: 'is-revision-modified' } );
	const { start, removed, added, end } = changedWords( before, after );
	return (
		<h1 { ...blockProps }>
			{ start }
			{ removed ? (
				<del className="revision-diff-removed">{ removed }</del>
			) : null }
			{ added ? (
				<ins className="revision-diff-added">{ added }</ins>
			) : null }
			{ end }
		</h1>
	);
}

function RevisionedTitle( { BlockEdit, ...props } ) {
	const isPhone = usePhoneScreen();
	const { currentRevision, previousRevision, titleChanged } =
		useRevisionedDocumentIdentity( {
			postId: props.context?.postId,
			postType: props.context?.postType,
		} );
	return isPhone && titleChanged ? (
		<ChangedTitle
			before={ previousRevision.title?.raw ?? '' }
			after={ currentRevision.title?.raw ?? '' }
		/>
	) : (
		<BlockEdit { ...props } />
	);
}

const withRevisionedTitle = createHigherOrderComponent(
	( BlockEdit ) =>
		function TitleOrRevisionedTitle( props ) {
			return props.name === 'core/post-title' ? (
				<RevisionedTitle { ...props } BlockEdit={ BlockEdit } />
			) : (
				<BlockEdit { ...props } />
			);
		},
	'withRevisionedTitle'
);

// Before the dateline's, which goes under whichever title shows.
addFilter(
	'editor.BlockEdit',
	'cortext/revision-title',
	withRevisionedTitle,
	9
);
