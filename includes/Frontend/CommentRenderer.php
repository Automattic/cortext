<?php
/**
 * Leaves the comments in a document's text out of what visitors get.
 *
 * They come from Markdown files, where they're for whoever edits them, and
 * anyone could read them in the page's source.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Frontend;

defined( 'ABSPATH' ) || exit;

use Cortext\Markdown\Comments;
use Cortext\PostType\Document;

final class CommentRenderer {

	/** Blocks a file's comments are in. */
	private const BLOCKS = array( 'core/paragraph', 'core/heading', 'core/list-item', 'core/table', 'core/details' );

	public function register(): void {
		add_filter( 'render_block', array( $this, 'render' ), 10, 2 );
	}

	/**
	 * A block without its comments. A paragraph with nothing else goes too.
	 *
	 * @param string              $html  Rendered block.
	 * @param array<string,mixed> $block Parsed block.
	 */
	public function render( string $html, array $block ): string {
		if ( ! in_array( $block['blockName'], self::BLOCKS, true ) || ! str_contains( $html, '<!--' ) || Document::POST_TYPE !== get_post_type() ) {
			return $html;
		}
		$html = Comments::without( $html );
		return 'core/paragraph' === $block['blockName'] && preg_match( '#^\s*<p[^>]*>\s*</p>\s*$#', $html ) ? '' : $html;
	}
}
