// Whether keyboard input aimed at this element is text the user is typing.
export default function isEditableTarget( target ) {
	if ( ! target ) {
		return false;
	}
	if ( target.tagName === 'IFRAME' ) {
		return true;
	}
	const tag = target.tagName;
	if ( tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' ) {
		return true;
	}
	return target.isContentEditable === true;
}
