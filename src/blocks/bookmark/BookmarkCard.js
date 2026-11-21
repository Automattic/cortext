import { useState } from '@wordpress/element';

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
 * @param {string}   [props.siteName]
 * @param {Function} [props.onClick]
 */
export default function BookmarkCard( {
	url,
	title,
	description,
	image,
	icon,
	siteName,
	onClick,
} ) {
	const [ failed, setFailed ] = useState( {} );
	const showImage = image && failed.image !== image;
	const showIcon = icon && failed.icon !== icon;

	return (
		<a
			className="cortext-bookmark"
			href={ url }
			target="_blank"
			rel="noopener noreferrer"
			onClick={ onClick }
		>
			<span className="cortext-bookmark__text">
				<span className="cortext-bookmark__title">
					{ title || url }
				</span>
				{ description && (
					<span className="cortext-bookmark__description">
						{ description }
					</span>
				) }
				<span className="cortext-bookmark__site">
					{ showIcon && (
						<img
							className="cortext-bookmark__icon"
							src={ icon }
							alt=""
							referrerPolicy="no-referrer"
							onError={ () =>
								setFailed( ( prev ) => ( { ...prev, icon } ) )
							}
						/>
					) }
					<span className="cortext-bookmark__site-name">
						{ siteName || url }
					</span>
				</span>
			</span>
			{ showImage && (
				<span className="cortext-bookmark__image">
					<img
						src={ image }
						alt=""
						referrerPolicy="no-referrer"
						onError={ () =>
							setFailed( ( prev ) => ( { ...prev, image } ) )
						}
					/>
				</span>
			) }
		</a>
	);
}
