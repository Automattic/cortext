import { useState } from '@wordpress/element';

import RemoteIcon from '../../components/RemoteIcon';

/**
 * The bookmark card. Markup and class names match the PHP render in
 * `includes/Block/Bookmark.php`, so `style.scss` styles both.
 *
 * The image and icon load from the linked site. If either fails, the card
 * drops it and keeps the text.
 *
 * @param {Object}   props
 * @param {string}   props.url
 * @param {string}   [props.title]
 * @param {string}   [props.description]
 * @param {string}   [props.image]
 * @param {string}   [props.icon]
 * @param {Function} [props.onClick]
 */
export default function BookmarkCard( {
	url,
	title,
	description,
	image,
	icon,
	onClick,
} ) {
	const [ failedImage, setFailedImage ] = useState( null );
	const showImage = image && failedImage !== image;

	return (
		<a
			className="cortext-bookmark"
			href={ url }
			target="_blank"
			rel="noopener noreferrer"
			onClick={ onClick }
		>
			<span className="cortext-bookmark__text">
				<RemoteIcon className="cortext-bookmark__icon" src={ icon } />
				<span className="cortext-bookmark__title">
					{ title || url }
				</span>
				{ description && (
					<span className="cortext-bookmark__description">
						{ description }
					</span>
				) }
				<span className="cortext-bookmark__url">{ url }</span>
			</span>
			{ showImage && (
				<span className="cortext-bookmark__image">
					<img
						src={ image }
						alt=""
						referrerPolicy="no-referrer"
						onError={ () => setFailedImage( image ) }
					/>
				</span>
			) }
		</a>
	);
}
