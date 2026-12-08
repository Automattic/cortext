<?php
/**
 * The content of a row that holds a discussion, like an issue: its body,
 * then each comment in a group headed by who wrote it and when.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Sources;

defined( 'ABSPATH' ) || exit;

use Cortext\Block\Markup;
use Cortext\Html\HtmlToBlocks;

final class Discussion {

	/**
	 * Block markup for a body and its comments.
	 *
	 * @param string  $body_html Body as HTML.
	 * @param array[] $comments  Comments, oldest first, as `{ author,
	 *                           created_at, html }`.
	 */
	public static function content( string $body_html, array $comments ): string {
		$converter = new HtmlToBlocks();
		$markup    = $converter->convert( $body_html );
		if ( array() === $comments ) {
			return $markup;
		}

		$blocks = array( Markup::block( 'core/separator', array(), '<hr class="wp-block-separator has-alpha-channel-opacity"/>' ) );
		foreach ( $comments as $comment ) {
			$when   = strtotime( (string) ( $comment['created_at'] ?? '' ) );
			$header = sprintf(
				/* translators: 1: who wrote the comment, 2: when they wrote it. */
				__( '%1$s on %2$s', 'cortext' ),
				'<strong>' . esc_html( (string) ( $comment['author'] ?? '' ) ) . '</strong>',
				esc_html( false === $when ? '' : wp_date( (string) get_option( 'date_format' ), $when ) )
			);
			$inner    = array_merge(
				array( Markup::block( 'core/paragraph', array(), '<p>' . $header . '</p>' ) ),
				array_values( array_filter( parse_blocks( $converter->convert( (string) ( $comment['html'] ?? '' ) ) ), static fn( $block ) => null !== $block['blockName'] ) )
			);
			$blocks[] = Markup::block( 'core/group', array( 'layout' => array( 'type' => 'constrained' ) ), '<div class="wp-block-group">', '</div>', $inner );
		}
		return $markup . ( '' === $markup ? '' : "\n\n" ) . serialize_blocks( $blocks );
	}
}
