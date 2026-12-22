<?php
/**
 * Server-side registration for the `cortext/document-properties` block.
 *
 * Every document carries the block in `post_content`. On the public side it
 * prints the document's properties like the editor's properties panel: one
 * group per trait, headed by the collection's icon and name, each property in
 * its collection's row-detail order with its type icon. Documents without
 * traits print nothing.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Editor;

defined( 'ABSPATH' ) || exit;

use Cortext\Documents;
use Cortext\Fields\OptionGroups;
use Cortext\Fields\PropertyText;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentIdentity;
use WP_Post;

final class DocumentPropertiesBlock {

	public const BLOCK_NAME = 'cortext/document-properties';

	/**
	 * The collection glyph and the property type icons, as SVG markup drawn
	 * from the editor's icons; `tests/js/blocks/documentPropertiesIcons.test.js`
	 * keeps them equal.
	 *
	 * @var array{collection:string,types:array<string,string>}|null
	 */
	private static ?array $icons = null;

	public function __construct( private PropertyText $property_text = new PropertyText() ) {}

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
	 * Prints the document's properties, one group per trait. Empty values are
	 * left out, and so is a group with none left. REST responses skip it: the
	 * app reads a row's values from the row itself, and rendering them into
	 * `content.rendered` would compute them twice per row.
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
		if ( ! $row instanceof WP_Post || Document::POST_TYPE !== $row->post_type ) {
			return '';
		}

		$groups = '';
		foreach ( ( new Documents() )->find_visible_traits_for_document( $row ) as $collection ) {
			$items = '';
			foreach ( Document::detail_layout_visible_field_ids( (int) $collection->ID ) as $field_id ) {
				$value = $this->property_text->markup_for_row( (int) $row->ID, (string) $field_id, true );
				if ( '' === $value ) {
					continue;
				}
				$items .= sprintf(
					'<div class="cortext-document-properties__item"><dt class="cortext-document-properties__label">%1$s<span>%2$s</span></dt><dd class="cortext-document-properties__value cortext-property">%3$s</dd></div>',
					self::type_icon_markup( $field_id ),
					esc_html( (string) get_post_field( 'post_title', $field_id ) ),
					$value
				);
			}
			if ( '' === $items ) {
				continue;
			}
			$groups .= sprintf(
				'<div class="cortext-property-group"><div class="cortext-property-group__header">%1$s<span class="cortext-property-group__title">%2$s</span></div><dl class="cortext-document-properties__list">%3$s</dl></div>',
				self::collection_icon_markup( $collection ),
				esc_html( self::trait_label( $collection ) ),
				$items
			);
		}

		if ( '' === $groups ) {
			return '';
		}
		return sprintf(
			'<div %1$s>%2$s</div>',
			get_block_wrapper_attributes( array( 'class' => 'cortext-document-properties' ) ),
			$groups
		);
	}

	/**
	 * What one of the collection's documents is called, else its title. As
	 * `traitLabel()` in `src/documents/traits.js`.
	 *
	 * @param WP_Post $collection Collection document.
	 */
	private static function trait_label( WP_Post $collection ): string {
		$singular = trim( (string) get_post_meta( $collection->ID, Document::SINGULAR_NAME_META, true ) );
		return '' !== $singular ? $singular : get_the_title( $collection );
	}

	/**
	 * The collection's icon, or the collection glyph when it has none, as
	 * `COLLECTION_ICON` in `src/documents/icons.js`. The glyph is drawn here,
	 * so a page doesn't load the icon runtime for it.
	 *
	 * @param WP_Post $collection Collection document.
	 */
	private static function collection_icon_markup( WP_Post $collection ): string {
		$decoded = json_decode( (string) get_post_meta( $collection->ID, DocumentIdentity::META_KEY, true ), true );
		$markup  = is_array( $decoded ) ? DocumentIconBlock::icon_markup( $decoded ) : '';
		if ( '' === $markup ) {
			$markup = '<span class="cortext-document-icon cortext-document-icon--wp" aria-hidden="true">' . self::icons()['collection'] . '</span>';
		}
		return '<span class="cortext-property-group__icon">' . $markup . '</span>';
	}

	/**
	 * The icon of a property's type. A select with status groups shows the
	 * Status icon, as `cortextIconType` does in `src/hooks/fieldMapping.js`.
	 *
	 * @param int $field_id Field post ID.
	 */
	private static function type_icon_markup( int $field_id ): string {
		$type = (string) get_post_meta( $field_id, 'type', true );
		if ( 'select' === $type && OptionGroups::is_status( $field_id ) ) {
			$type = 'status';
		}
		$svg = self::icons()['types'][ '' === $type ? 'text' : $type ] ?? '';
		return '' === $svg ? '' : '<span class="cortext-field-type-icon" aria-hidden="true">' . $svg . '</span>';
	}

	/**
	 * The icons file, read once per request.
	 *
	 * @return array{collection:string,types:array<string,string>}
	 */
	private static function icons(): array {
		if ( null === self::$icons ) {
			$json        = file_get_contents( __DIR__ . '/document-properties-icons.json' ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents -- Local file shipped with the plugin.
			self::$icons = json_decode( (string) $json, true );
		}
		return self::$icons;
	}

	/**
	 * The header blocks a document's content opens with: everything up to
	 * the end of its properties block, or nothing when it has none.
	 *
	 * @param string $content Post content.
	 */
	public static function header_blocks( string $content ): string {
		if ( ! preg_match( '#<!--\s+wp:' . preg_quote( self::BLOCK_NAME, '#' ) . '(?=[\s/]).*?/-->#s', $content, $match, PREG_OFFSET_CAPTURE ) ) {
			return '';
		}
		return substr( $content, 0, $match[0][1] + strlen( $match[0][0] ) );
	}
}
