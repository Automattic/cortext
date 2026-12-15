// The document's date under its title, as a newspaper's dateline. It's
// always there and the document style shows it or not (`dateline` in
// `Themes::styles()`); published pages add the same element on the server
// (`SiteAppearance::add_dateline()`), so both read alike.
import { createHigherOrderComponent } from '@wordpress/compose';
import { useEntityProp } from '@wordpress/core-data';
import { dateI18n, getSettings } from '@wordpress/date';
import { addFilter } from '@wordpress/hooks';

function Dateline( { postType, postId } ) {
	const [ date ] = useEntityProp( 'postType', postType, 'date', postId );
	if ( ! date ) {
		return null;
	}
	return (
		<time
			className="cortext-dateline"
			dateTime={ date }
			// Outside the blocks, so a selection across them doesn't edit it.
			contentEditable={ false }
		>
			{ dateI18n( getSettings().formats.date, date ) }
		</time>
	);
}

const withDateline = createHigherOrderComponent(
	( BlockEdit ) =>
		function DatelineAfterTitle( props ) {
			if ( props.name !== 'core/post-title' ) {
				return <BlockEdit { ...props } />;
			}
			return (
				<>
					<BlockEdit { ...props } />
					<Dateline
						postType={ props.context?.postType }
						postId={ props.context?.postId }
					/>
				</>
			);
		},
	'withDateline'
);

addFilter( 'editor.BlockEdit', 'cortext/dateline', withDateline );
