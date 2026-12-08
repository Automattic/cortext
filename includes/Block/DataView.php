<?php
/**
 * Server-side registration and rendering for the cortext/data-view block.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Block;

defined( 'ABSPATH' ) || exit;

use Cortext\Frontend\Assets;
use Cortext\PostType\Document;

final class DataView {

	public const BLOCK_NAME = 'cortext/data-view';

	public function register(): void {
		add_action( 'init', array( $this, 'register_block' ) );
	}

	public function register_block(): void {
		register_block_type(
			self::block_path(),
			array(
				'render_callback' => array( $this, 'render' ),
			)
		);
	}

	/**
	 * The view a data-view block shows when it doesn't store one.
	 */
	public static function default_view(): array {
		$metadata = wp_json_file_decode( self::block_path() . '/block.json', array( 'associative' => true ) );
		return (array) ( $metadata['attributes']['view']['default'] ?? array() );
	}

	/**
	 * IDs of the collections the data-view blocks in some content show, at
	 * any depth, each once.
	 *
	 * Blocks reached only through another post, such as a synced pattern,
	 * aren't followed.
	 *
	 * @param string $content Serialized block content.
	 * @return int[]
	 */
	public static function collection_ids_in( string $content ): array {
		if ( ! str_contains( $content, '<!-- wp:' . self::BLOCK_NAME ) ) {
			return array();
		}

		$ids  = array();
		$walk = static function ( array $blocks ) use ( &$walk, &$ids ): void {
			foreach ( $blocks as $block ) {
				$collection_id = (int) ( $block['attrs']['collectionId'] ?? 0 );
				if ( self::BLOCK_NAME === ( $block['blockName'] ?? null ) && $collection_id > 0 ) {
					$ids[ $collection_id ] = $collection_id;
				}
				if ( ! empty( $block['innerBlocks'] ) ) {
					$walk( $block['innerBlocks'] );
				}
			}
		};
		$walk( parse_blocks( $content ) );

		return array_values( $ids );
	}

	/**
	 * Directory of the block's `block.json`: the build, or the source when
	 * there's no build.
	 */
	private static function block_path(): string {
		$block_path = CORTEXT_PATH . 'build/blocks/data-view';
		return is_readable( $block_path . '/block.json' ) ? $block_path : CORTEXT_PATH . 'src/blocks/data-view';
	}

	/**
	 * Renders the data-view block on the public frontend.
	 *
	 * Outputs a container div with the block attributes as inline JSON.
	 * The frontend JS hydrates an interactive DataViews instance into it.
	 *
	 * @param array  $attributes Block attributes.
	 * @param string $content    Inner block content (unused).
	 * @return string HTML output.
	 */
	// phpcs:ignore Generic.CodeAnalysis.UnusedFunctionParameter.FoundAfterLastUsed
	public function render( array $attributes, string $content ): string {
		$collection_id = $attributes['collectionId'] ?? 0;
		if ( ! $collection_id ) {
			return '';
		}

		$collection = get_post( $collection_id );
		if ( ! $collection || ! Document::is_collection_post( $collection ) ) {
			return '';
		}

		if ( 'publish' !== $collection->post_status ) {
			return '';
		}

		Assets::enqueue_frontend_runtime();

		// Escape <, >, and & so a `view` attribute containing `</script>` can't
		// break out of the inline JSON island below.
		$init_data = wp_json_encode(
			array(
				'collectionId' => $collection_id,
				'view'         => $attributes['view'] ?? array(),
			),
			JSON_HEX_TAG | JSON_HEX_AMP
		);

		$wrapper_attributes = get_block_wrapper_attributes(
			array( 'data-cortext-data-view' => '' )
		);

		return sprintf(
			'<div %s><script type="application/json" class="cortext-dv-init">%s</script></div>',
			$wrapper_attributes,
			$init_data
		);
	}
}
