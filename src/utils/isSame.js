/**
 * Whether two values that can be sent as JSON are the same.
 *
 * @param {*} a First value.
 * @param {*} b Second value.
 * @return {boolean} Whether they are.
 */
export default function isSame( a, b ) {
	return a === b || JSON.stringify( a ) === JSON.stringify( b );
}
