<?php
/**
 * Server-side registration and rendering for the cortext/custom-block block.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Block;

defined( 'ABSPATH' ) || exit;

use Cortext\CustomBlocks\BlockData;
use Cortext\CustomBlocks\Library;
use Cortext\Frontend\Assets;
use Cortext\PostType\Document;
use WP_Block;

final class CustomBlock {

	public const BLOCK_NAME = 'cortext/custom-block';

	public function register(): void {
		add_action( 'init', array( $this, 'register_block' ) );
	}

	public function register_block(): void {
		$block_path = CORTEXT_PATH . 'build/blocks/custom-block';
		if ( ! is_readable( $block_path . '/block.json' ) ) {
			$block_path = CORTEXT_PATH . 'src/blocks/custom-block';
		}
		register_block_type( $block_path, array( 'render_callback' => array( $this, 'render' ) ) );
	}

	/**
	 * Row keys the custom blocks in some content show of a collection.
	 *
	 * @param array[] $attributes Attributes of the custom blocks for the collection.
	 * @return array<string,true>
	 */
	public static function row_keys( array $attributes ): array {
		$keys = array();
		foreach ( $attributes as $block ) {
			foreach ( (array) ( $block['matches'] ?? array() ) as $field_id ) {
				$keys[ 'field-' . (int) $field_id ] = true;
			}
		}
		return $keys;
	}

	/**
	 * Prints the block's code and its documents for the page's script to put
	 * in an isolated frame. Without JavaScript, or once the block is removed,
	 * readers get the same values as a table.
	 *
	 * @param array         $attributes Block attributes.
	 * @param string        $content    Inner block content (unused).
	 * @param WP_Block|null $block      Block instance, for the post context.
	 * @return string HTML output.
	 */
	// phpcs:ignore Generic.CodeAnalysis.UnusedFunctionParameter.FoundBeforeLastUsed
	public function render( array $attributes, string $content, ?WP_Block $block = null ): string {
		$collection = get_post( (int) ( $attributes['collectionId'] ?? 0 ) );
		if ( ! $collection || 'publish' !== $collection->post_status || ! Document::is_collection_post( $collection ) ) {
			return '';
		}

		$installed = Library::get( (string) ( $attributes['name'] ?? '' ) );
		$source    = PublicViewFields::source_token( (int) ( $block->context['postId'] ?? 0 ) );

		// The page may end up in a cache, so it carries what visitors can
		// read, whoever is looking.
		$user_id = get_current_user_id();
		wp_set_current_user( 0 );
		$data = BlockData::read( $installed, $collection->ID, (array) ( $attributes['matches'] ?? array() ), 'view', $source );
		wp_set_current_user( $user_id );
		if ( is_wp_error( $data ) ) {
			return '';
		}

		$table = self::table( $data );
		if ( ! $installed ) {
			return sprintf( '<div %s>%s</div>', get_block_wrapper_attributes(), $table );
		}

		Assets::enqueue_frontend_runtime();
		return sprintf(
			'<div %s><script type="application/json" class="cortext-custom-block-init">%s</script><noscript>%s</noscript></div>',
			get_block_wrapper_attributes( array( 'data-cortext-custom-block' => '' ) ),
			// Escaped so code or a title with `</script>` can't end the element.
			wp_json_encode(
				array(
					'title' => $installed['title'],
					'code'  => $installed['code'],
					'data'  => $data,
				),
				JSON_HEX_TAG | JSON_HEX_AMP
			),
			$table
		);
	}

	private static function table( array $data ): string {
		$properties = (array) $data['properties'];
		$head       = '<th>' . esc_html__( 'Title', 'cortext' ) . '</th>';
		foreach ( $properties as $property ) {
			$head .= '<th>' . esc_html( $property['label'] ) . '</th>';
		}
		$body = '';
		foreach ( $data['documents'] as $document ) {
			$values = (array) $document['properties'];
			$body  .= '<tr><td>' . esc_html( $document['title'] ) . '</td>';
			foreach ( $properties as $key => $property ) {
				$body .= '<td>' . esc_html( self::text( $values[ $key ] ?? null, $property ) ) . '</td>';
			}
			$body .= '</tr>';
		}
		return '<table><thead><tr>' . $head . '</tr></thead><tbody>' . $body . '</tbody></table>';
	}

	private static function text( mixed $value, array $property ): string {
		if ( is_bool( $value ) ) {
			return $value ? __( 'Yes', 'cortext' ) : __( 'No', 'cortext' );
		}
		$labels = array_column( $property['options'], 'label', 'value' );
		return implode( ', ', array_map( static fn( $item ): string => (string) ( $labels[ $item ] ?? $item ), (array) $value ) );
	}
}
