<?php
/**
 * Server-side registration for the `cortext/document-properties` block.
 *
 * Every document carries the block in `post_content`. On the public side it
 * prints the row's properties, in each collection's row-detail order, drawn
 * like the properties panel, and nothing for documents that aren't rows.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Editor;

defined( 'ABSPATH' ) || exit;

use Cortext\Documents;
use Cortext\Fields\PropertyText;
use Cortext\PostType\Document;
use WP_Post;

final class DocumentPropertiesBlock {

	public const BLOCK_NAME = 'cortext/document-properties';

	public function register(): void {
		add_action( 'init', array( $this, 'register_block' ) );
	}

	public function register_block(): void {
		register_block_type(
			self::BLOCK_NAME,
			array(
				'api_version'     => 3,
				'title'           => __( 'Document properties', 'cortext' ),
				'category'        => 'widgets',
				'icon'            => 'list-view',
				'uses_context'    => array( 'postId', 'postType' ),
				'supports'        => array(
					'html'     => false,
					'reusable' => false,
					'multiple' => false,
					'inserter' => false,
				),
				'render_callback' => array( $this, 'render' ),
			)
		);
	}

	/**
	 * Prints the row's visible properties as a description list. Fields come
	 * from every collection the visitor may read on this row, each in its
	 * row-detail order, and empty values are left out. REST responses skip
	 * it: the app reads a row's values from the row itself, and rendering
	 * them into `content.rendered` would compute them twice per row.
	 *
	 * @param array     $attributes Block attributes (unused).
	 * @param string    $content    Inner HTML (none; block is dynamic).
	 * @param \WP_Block $block      Parsed block instance, carrying context.
	 */
	public function render( $attributes, $content, $block ): string {
		unset( $attributes, $content );
		if ( wp_is_serving_rest_request() ) {
			return '';
		}
		$row = get_post( (int) ( $block->context['postId'] ?? 0 ) );
		if ( ! $row instanceof WP_Post || Document::POST_TYPE !== $row->post_type || post_password_required( $row ) ) {
			return '';
		}

		$property_text = new PropertyText();
		$items         = '';
		$seen          = array();
		foreach ( ( new Documents() )->find_visible_traits_for_document( $row ) as $collection ) {
			if ( ! Document::can_access_collection_fields( $collection, 'view' ) ) {
				continue;
			}
			foreach ( Document::detail_layout_visible_field_ids( (int) $collection->ID ) as $field_id ) {
				if ( isset( $seen[ $field_id ] ) ) {
					continue;
				}
				$seen[ $field_id ] = true;
				$value             = $property_text->markup_for_row( (int) $row->ID, (string) $field_id );
				if ( '' === $value ) {
					continue;
				}
				$items .= sprintf(
					'<div class="cortext-document-properties__item"><dt>%1$s</dt><dd class="cortext-property">%2$s</dd></div>',
					esc_html( (string) get_post_field( 'post_title', $field_id ) ),
					$value
				);
			}
		}

		if ( '' === $items ) {
			return '';
		}
		return sprintf(
			'<dl %1$s>%2$s</dl>',
			get_block_wrapper_attributes( array( 'class' => 'cortext-document-properties' ) ),
			$items
		);
	}
}
