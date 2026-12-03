import { createBlock } from '@wordpress/blocks';
import { renderToString } from '@wordpress/element';

const transforms = {
	from: [
		{
			type: 'block',
			blocks: [ 'core/embed' ],
			isMatch: ( { url } ) => !! url,
			transform: ( { url } ) =>
				createBlock( 'cortext/bookmark', { url } ),
		},
	],
	to: [
		{
			type: 'block',
			blocks: [ 'core/paragraph' ],
			isMatch: ( { url } ) => !! url,
			transform: ( { url } ) =>
				createBlock( 'core/paragraph', {
					content: renderToString( <a href={ url }>{ url }</a> ),
				} ),
		},
		{
			type: 'block',
			blocks: [ 'core/embed' ],
			isMatch: ( { url } ) => !! url,
			transform: ( { url } ) => createBlock( 'core/embed', { url } ),
		},
	],
};

export default transforms;
