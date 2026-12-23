<?php
/**
 * Integration tests for opening a folder on another computer: with nothing
 * in the media library, for someone else and at another address.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests\Integration;

// phpcs:disable WordPress.WP.AlternativeFunctions -- Tests work on a real temporary folder.

use Cortext\Markdown\FolderFiles;
use Cortext\PostType\Template;
use Cortext\Templates;

final class Test_Folder_Move extends Folder_Move_Test_Case {

	/**
	 * Markup with its files by name, wherever they are.
	 *
	 * @param string $content Block markup.
	 */
	private static function by_name( string $content ): string {
		$content = (string) preg_replace( array( '#https?://[^\s"\'<>()\\\\]+/uploads/\d+/\d+/#', '/<!-- wp:(?:post-title|cortext\/document-\w+) [^\n]*?\/-->/', '/\s+(?=<)|(?<=>)\s+/' ), array( 'uploads/', '', '' ), $content );
		return (string) preg_replace_callback(
			'/("(?:id|mediaId)":|wp-image-)(\d+)/',
			static fn( array $id ): string => $id[1] . basename( (string) get_attached_file( (int) $id[2] ) ),
			$content
		);
	}

	/**
	 * Blocks kept whole, with a file in every place they can have one.
	 *
	 * @return array<string,array{0:string}>
	 */
	public static function kept(): array {
		return array(
			'video with subtitles'         => array( '<!-- wp:video {"id":{ride.mp4:id},"tracks":[{"src":"{notes.txt}","label":"English","srcLang":"en","kind":"subtitles"}]} --><figure class="wp-block-video"><video controls src="{ride.mp4}"><track src="{notes.txt}" kind="subtitles" label="English" srclang="en"/></video></figure><!-- /wp:video -->' ),
			'image beside another link'    => array( '<!-- wp:media-text {"mediaId":{tram.png:id},"mediaLink":"{plan.pdf}","linkDestination":"custom","mediaType":"image"} --><div class="wp-block-media-text is-stacked-on-mobile"><figure class="wp-block-media-text__media"><a href="{plan.pdf}"><img alt="" class="wp-image-{tram.png:id} size-full" src="{tram.png}"/></a></figure><div class="wp-block-media-text__content"><!-- wp:paragraph --><p>Beside</p><!-- /wp:paragraph --></div></div><!-- /wp:media-text -->' ),
			'bookmark'                     => array( '<!-- wp:cortext/bookmark {"url":"https://example.net/a","title":"A","icon":"{flag.png}","image":"{tram.png}"} /-->' ),
			'an address it has no key for' => array( '<!-- wp:group {"metadata":{"name":"{plan.pdf}"}} --><div class="wp-block-group"><!-- wp:image {"id":{tram.png:id},"sizeSlug":"full","linkDestination":"none"} --><figure class="wp-block-image size-full"><img alt="" class="wp-image-{tram.png:id}" src="{tram.png}"/></figure><!-- /wp:image --></div><!-- /wp:group -->' ),
			'image that links to a file'   => array( '<!-- wp:image {"id":{tram.png:id},"sizeSlug":"full","linkDestination":"custom"} --><figure class="wp-block-image size-full"><a href="{plan.pdf}"><img src="{tram.png}" alt="" class="wp-image-{tram.png:id}"/></a></figure><!-- /wp:image -->' ),
		);
	}

	/**
	 * What a block shows is there on another computer.
	 *
	 * @dataProvider kept
	 *
	 * @param string $block Block.
	 */
	public function test_a_block_brings_its_files_along( string $block ): void {
		$content = $this->fill( $block );
		$id      = $this->page( 'Trip', 'x' );
		$this->set_content( $id, $content );
		$this->start();
		$before = self::by_name( $content );
		$files  = $this->files();
		preg_match_all( '#uploads/([\w-]+\.\w+)#', (string) preg_replace( '/"name":"[^"]*"/', '', $before ), $names );

		$this->move();
		$now = (string) get_post( $this->id( 'Trip' ) )->post_content;
		foreach ( array_unique( $names[1] ) as $name ) {
			$this->assertFileExists( $this->root . '/attachments/' . $name );
			$this->assertStringContainsString( self::THERE . '/wp-content/uploads/' . gmdate( 'Y/m' ) . '/' . $name, $now );
		}
		$this->assertSame( self::sorted( $before ), self::sorted( self::by_name( $now ) ) );
		$this->assertSame( $files, $this->files() );
	}

	/**
	 * The parts of some markup, in one order: WordPress sorts attributes.
	 *
	 * @param string $content Block markup.
	 * @return string[]
	 */
	private static function sorted( string $content ): array {
		$parts = preg_split( '#[\s,{}/>]+#', $content );
		sort( $parts );
		return array_values( array_filter( $parts ) );
	}

	/** A template has its files from the start, those only a property has too. */
	public function test_a_template_brings_its_files_along(): void {
		$books = $this->collection( 'Books' );
		$field = $this->files_field( $books );
		( new Templates() )->create(
			array(
				'kind'          => Templates::KIND_ROW,
				'collection_id' => $books,
				'title'         => 'Novel',
				'content'       => $this->fill( '<!-- wp:audio {"id":{fado.mp3:id}} --><figure class="wp-block-audio"><audio controls src="{fado.mp3}"></audio></figure><!-- /wp:audio -->' ),
				'field_values'  => array( 'field-' . $field => array( $this->upload( 'plan.pdf' ), $this->upload( 'maps.zip' ) ) ),
			)
		);
		$this->start();
		$files = $this->files();
		$this->assertStringContainsString( 'maps.zip', $files['Books/.templates/Novel.md'] );

		$this->move();
		$template = get_posts(
			array(
				'post_type'   => Template::POST_TYPE,
				'post_status' => 'any',
			)
		)[0];
		$values   = (array) get_post_meta( $template->ID, Template::META_FIELD_VALUES, true );
		$this->assertSame( array( 'plan.pdf', 'maps.zip' ), array_map( static fn( $id ): string => basename( (string) get_attached_file( (int) $id ) ), (array) reset( $values ) ) );
		$this->assertStringContainsString( self::THERE, $template->post_content );
		$this->assertSame( '', get_post_meta( $template->ID, FolderFiles::WAITING, true ) );
		$this->assertSame( $files, $this->files() );
	}
}
