import './DocumentBar.scss';

/**
 * The bar over a document, saying what's on screen when it isn't the document
 * as usual: a template, or a version from History.
 *
 * @param {Object}  props
 * @param {string}  [props.className] Class for what the bar holds.
 * @param {Element} props.children    What the bar holds.
 */
export default function DocumentBar( { className = '', children } ) {
	return (
		<div className={ `cortext-document-bar ${ className }`.trim() }>
			{ children }
		</div>
	);
}
