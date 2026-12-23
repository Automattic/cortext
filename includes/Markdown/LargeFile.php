<?php
/**
 * The notice that stands where a file too large to copy would go.
 *
 * It's a block only the editor shows: published pages have nothing there,
 * since it would tell visitors about a file they can't see. The Markdown
 * stays as it was typed, and once a smaller file with that name is in the
 * folder, reading the document again puts it in the notice's place.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Markdown;

defined( 'ABSPATH' ) || exit;

use Cortext\Editor\DocumentCoverBlock;
use Cortext\Html\HtmlTree;

final class LargeFile {

	public const BLOCK_NAME = 'cortext/large-file';

	/** Attribute a cover block has the same in, with `path` and `size`. */
	public const COVER = 'tooLarge';

	public function register(): void {
		add_action( 'init', array( $this, 'register_block' ) );
	}

	public function register_block(): void {
		register_block_type(
			self::BLOCK_NAME,
			array(
				'api_version'     => 3,
				'title'           => __( 'File too large to copy', 'cortext' ),
				'category'        => 'media',
				'uses_context'    => array( 'postId' ),
				'supports'        => array(
					'html'     => false,
					'reusable' => false,
					'inserter' => false,
				),
				'attributes'      => array(
					'path' => array( 'type' => 'string' ),
					'size' => array( 'type' => 'number' ),
					'kind' => array( 'type' => 'string' ),
					'look' => array( 'type' => 'string' ),
				),
				'render_callback' => '__return_empty_string',
			)
		);
	}

	/**
	 * The notice for an image or a file on its own in a Markdown file. What
	 * the file says of it goes in `look`, to write it again.
	 *
	 * @param array                       $node Image element.
	 * @param array{path:string,size:int} $file The file.
	 */
	public static function build( array $node, array $file ): array {
		$settings = json_decode( Images::unpack( HtmlTree::attribute( $node, ImageBlock::SETTINGS ) ), true );
		$look     = array_filter(
			array(
				'alt'      => HtmlTree::attribute( $node, 'alt' ),
				'title'    => HtmlTree::attribute( $node, 'title' ),
				'width'    => HtmlTree::attribute( $node, ImageBlock::WIDTH ),
				'height'   => HtmlTree::attribute( $node, ImageBlock::HEIGHT ),
				'anchor'   => (string) strstr( Links::original( HtmlTree::attribute( $node, 'src' ) ), '#' ),
				'settings' => is_array( $settings ) ? $settings : array(),
			),
			static fn( $value ): bool => '' !== $value && array() !== $value
		);
		$attrs    = self::attributes( $file ) + array( 'kind' => FolderFiles::kind( $file['path'] ) );
		if ( array() !== $look ) {
			$attrs['look'] = Images::pack( (string) wp_json_encode( $look, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES ) );
		}
		return array(
			'blockName'    => self::BLOCK_NAME,
			'attrs'        => $attrs,
			'innerBlocks'  => array(),
			'innerHTML'    => '',
			'innerContent' => array(),
		);
	}

	/**
	 * What a notice's block has, or null when it doesn't say which file.
	 *
	 * @param array<string,mixed> $block Parsed block.
	 * @return array{path:string,size:int,kind:string,image:array<string,string>,anchor:string,settings:array<string,mixed>}|null
	 */
	public static function describe( array $block ): ?array {
		$attrs = $block['attrs'];
		$path  = self::BLOCK_NAME === $block['blockName'] && is_string( $attrs['path'] ?? null ) ? Images::unpack( $attrs['path'] ) : '';
		if ( '' === $path ) {
			return null;
		}
		$look = (array) json_decode( Images::unpack( (string) ( $attrs['look'] ?? '' ) ), true );
		return array(
			'path'     => $path,
			'size'     => (int) ( $attrs['size'] ?? 0 ),
			'kind'     => FolderFiles::kind( $path ),
			'image'    => array_map( 'strval', array_intersect_key( $look, array_flip( array( 'alt', 'title', 'width', 'height' ) ) ) ) + array_fill_keys( array( 'alt', 'title', 'width', 'height' ), '' ),
			'anchor'   => (string) ( $look['anchor'] ?? '' ),
			'settings' => (array) ( $look['settings'] ?? array() ),
		);
	}

	/**
	 * A document's content with the notice in its cover block.
	 *
	 * @param string                      $content Serialized blocks.
	 * @param array{path:string,size:int} $file    The file.
	 */
	public static function on_cover( string $content, array $file ): string {
		return (string) preg_replace_callback(
			'#<!-- wp:' . DocumentCoverBlock::BLOCK_NAME . ' .*?/-->#s',
			static function ( array $found ) use ( $file ): string {
				$block                         = parse_blocks( $found[0] )[0];
				$block['attrs'][ self::COVER ] = self::attributes( $file );
				return serialize_block( $block );
			},
			$content,
			1
		);
	}

	/**
	 * The files the notices in some content are about, with their size.
	 *
	 * @param string $content Serialized blocks.
	 * @return array<string,int> Sizes, by path.
	 */
	public static function in( string $content ): array {
		$found = array();
		$visit = static function ( array $blocks ) use ( &$visit, &$found ): void {
			foreach ( $blocks as $block ) {
				$file = self::BLOCK_NAME === $block['blockName'] ? $block['attrs'] : ( $block['attrs'][ self::COVER ] ?? null );
				if ( is_array( $file ) && is_string( $file['path'] ?? null ) ) {
					$found[ Images::unpack( $file['path'] ) ] = (int) ( $file['size'] ?? 0 );
				}
				$visit( $block['innerBlocks'] );
			}
		};
		if ( str_contains( $content, self::BLOCK_NAME ) || str_contains( $content, '"' . self::COVER . '"' ) ) {
			$visit( parse_blocks( $content ) );
		}
		ksort( $found );
		return $found;
	}

	/**
	 * A file as a block has it.
	 *
	 * @param array{path:string,size:int} $file The file.
	 * @return array{path:string,size:int}
	 */
	private static function attributes( array $file ): array {
		return array(
			'path' => Images::pack( $file['path'] ),
			'size' => $file['size'],
		);
	}
}
