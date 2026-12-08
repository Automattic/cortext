// Maps a rect measured inside an iframe to the parent document, clipped to
// the part of the iframe that is on screen.
export default function projectIframeRectToParent(
	rect,
	frameElement,
	iframeWindow
) {
	const frameRect = frameElement.getBoundingClientRect();
	const layoutWidth = frameElement.offsetWidth || frameRect.width;
	const layoutHeight = frameElement.offsetHeight || frameRect.height;
	if ( ! layoutWidth || ! layoutHeight ) {
		return null;
	}

	const frameScaleX = frameRect.width / layoutWidth;
	const frameScaleY = frameRect.height / layoutHeight;
	const contentLeft = frameRect.left + frameElement.clientLeft * frameScaleX;
	const contentTop = frameRect.top + frameElement.clientTop * frameScaleY;
	const contentWidth = frameElement.clientWidth * frameScaleX;
	const contentHeight = frameElement.clientHeight * frameScaleY;
	const viewportWidth = iframeWindow.innerWidth || frameElement.clientWidth;
	const viewportHeight =
		iframeWindow.innerHeight || frameElement.clientHeight;
	if (
		! contentWidth ||
		! contentHeight ||
		! viewportWidth ||
		! viewportHeight
	) {
		return null;
	}

	const scaleX = contentWidth / viewportWidth;
	const scaleY = contentHeight / viewportHeight;
	const left = Math.max( contentLeft, contentLeft + rect.left * scaleX );
	const top = Math.max( contentTop, contentTop + rect.top * scaleY );
	const right = Math.min(
		contentLeft + contentWidth,
		contentLeft + rect.right * scaleX
	);
	const bottom = Math.min(
		contentTop + contentHeight,
		contentTop + rect.bottom * scaleY
	);

	return { left, top, right, bottom };
}
