<?php
/**
 * Shows to-do checkboxes on rendered pages.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Frontend;

defined( 'ABSPATH' ) || exit;

use WP_HTML_Tag_Processor;

/**
 * A to-do is a `core/list-item` with a `checked` attribute. Its saved `<li>`
 * is core's, so the checkbox is added here: a disabled one, because visitors
 * see the state but don't change it. The item's own text gets a wrapper so a
 * ticked item can be struck through without striking its nested items.
 */
final class ToDoListRenderer {

	public function register(): void {
		add_filter( 'render_block_core/list-item', array( $this, 'render' ), 10, 2 );
	}

	/**
	 * Adds the checkbox and the text wrapper to a to-do's rendered item.
	 *
	 * @param string $content Rendered list item.
	 * @param array  $block   Parsed block.
	 */
	public function render( string $content, array $block ): string {
		$checked = $block['attrs']['checked'] ?? null;
		if ( ! is_bool( $checked ) ) {
			return $content;
		}

		$tags = new WP_HTML_Tag_Processor( $content );
		if ( ! $tags->next_tag( 'li' ) ) {
			return $content;
		}
		$tags->add_class( 'cortext-to-do' );
		if ( $checked ) {
			$tags->add_class( 'is-checked' );
		}
		$content = $tags->get_updated_html();

		// Saved list item markup keeps `>` out of attribute values, and rich
		// text can't hold a list, so the item's text runs from the end of the
		// opening tag to its first nested list or its closing tag.
		$text_start = strpos( $content, '>' ) + 1;
		$text_end   = preg_match( '#<(?:ul|ol)\b#i', $content, $match, PREG_OFFSET_CAPTURE, $text_start )
			? $match[0][1]
			: strrpos( $content, '</li>' );
		if ( false === $text_end || $text_end < $text_start ) {
			return $content;
		}

		// The text can hold links, so it names the checkbox by reference
		// instead of being wrapped in a label.
		$text_id = wp_unique_id( 'cortext-to-do-' );

		return substr( $content, 0, $text_start )
			. '<input type="checkbox" class="cortext-to-do__checkbox" aria-labelledby="' . esc_attr( $text_id ) . '" disabled' . ( $checked ? ' checked' : '' ) . ' />'
			. '<span class="cortext-to-do__text" id="' . esc_attr( $text_id ) . '">' . substr( $content, $text_start, $text_end - $text_start ) . '</span>'
			. substr( $content, $text_end );
	}
}
