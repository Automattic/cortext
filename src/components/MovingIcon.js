import { Icon } from '@wordpress/components';

import './MovingIcon.scss';

const LOCK_BODY =
	'M14.75 10.75H16.25C16.5261 10.75 16.75 10.9739 16.75 11.25V17.25C16.75 17.5261 16.5261 17.75 16.25 17.75H7.75C7.47386 17.75 7.25 17.5261 7.25 17.25V11.25C7.25 10.9739 7.47386 10.75 7.75 10.75H14.75Z';
const LOCK_SHACKLE =
	'M14.75 10.75V7.5C14.75 5.98122 13.5188 4.75 12 4.75C10.4812 4.75 9.25 5.98122 9.25 7.5V10.75';
// The end of the shackle that stays in the lock, so lifting it leaves no gap.
const LOCK_PIN = 'M14.75 10.75V8';

// The icons of `@wordpress/icons` cut into a part that stays and a part that
// moves, by motion. MovingIcon.scss moves them.
const DRAWINGS = {
	lock: { still: LOCK_BODY + LOCK_PIN, moving: LOCK_SHACKLE },
	unlock: { still: LOCK_BODY + LOCK_PIN, moving: LOCK_SHACKLE },
	archive: {
		still: 'M4.75 8.75V18C4.75 18.6904 5.30964 19.25 6 19.25H18C18.6904 19.25 19.25 18.6904 19.25 18V8.75',
		moving: 'M19.25 8.75H3.75V6C3.75 5.30964 4.30964 4.75 5 4.75H19C19.6904 4.75 20.25 5.30964 20.25 6V8.75H19.25',
	},
	trash: {
		still: 'M17 7.5L16.1588 17.1733C16.069 18.2068 15.2038 19 14.1664 19H9.83363C8.79622 19 7.93102 18.2068 7.84115 17.1733L7 7.5',
		moving: 'M5 7.5H19M14.9897 7.5C14.8627 5.96012 13.5727 4.75 12 4.75C10.4273 4.75 9.13731 5.96012 9.01027 7.5',
	},
};

/**
 * An icon that moves once when something happens. It's the plain icon until
 * then, and again right after.
 *
 * @param {Object}  props
 * @param {Object}  props.icon   Icon to show while it's still.
 * @param {?Object} props.motion Motion from `useIconMotion`, or null.
 * @param {number}  props.size   Size in pixels.
 */
export default function MovingIcon( { icon, motion, size = 24 } ) {
	if ( ! motion ) {
		return <Icon icon={ icon } size={ size } />;
	}
	const { still, moving } = DRAWINGS[ motion.name ];
	return (
		<svg
			key={ motion.startedAt }
			className={ `cortext-moving-icon cortext-moving-icon--${ motion.name }` }
			xmlns="http://www.w3.org/2000/svg"
			viewBox="0 0 24 24"
			width={ size }
			height={ size }
			// Inline, like the plain icon's: buttons fill their icons.
			style={ { fill: 'none' } }
			stroke="currentColor"
			strokeWidth="1.5"
			aria-hidden="true"
			focusable="false"
		>
			<path d={ still } />
			<path className="cortext-moving-icon__part" d={ moving } />
		</svg>
	);
}
