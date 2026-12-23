<?php
/**
 * What the integration tests about people and other computers share: users,
 * and opening the folder with nothing in the database, as someone else and
 * at another address.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests\Integration;

// phpcs:disable WordPress.WP.AlternativeFunctions -- Tests work on a real temporary folder.

use Cortext\Abilities\Abilities;
use Cortext\Markdown\Folder;
use Cortext\Markdown\FolderSync;
use Cortext\PostType\Document;
use Cortext\PostType\Field;
use Cortext\PostType\Template;

abstract class Folder_Move_Test_Case extends Folder_Test_Case {

	/** Address of the other computer's workspace. */
	protected const THERE = 'http://127.0.0.1:9992';

	/**
	 * Users made for the test.
	 *
	 * @var int[]
	 */
	private array $users = array();

	protected function tearDown(): void {
		parent::tearDown();
		remove_filter( 'upload_dir', array( self::class, 'there' ) );
		require_once ABSPATH . 'wp-admin/includes/user.php';
		array_map( 'wp_delete_user', $this->users );
		delete_option( 'cortext_markdown_folder_logins' );
	}

	/**
	 * Adds a user.
	 *
	 * @param string $login Login.
	 * @param string $name  Name people see.
	 * @param string $role  Role.
	 */
	protected function user( string $login, string $name = '', string $role = 'administrator' ): int {
		$id = wp_insert_user(
			array(
				'user_login'   => $login,
				'user_pass'    => 'x',
				'display_name' => '' === $name ? $login : $name,
				'role'         => $role,
			)
		);
		$this->assertIsInt( $id );
		$this->users[] = $id;
		return $id;
	}

	/**
	 * Adds a property to a collection.
	 *
	 * @param int                 $collection Collection ID.
	 * @param string              $title      Name.
	 * @param string              $type       Type.
	 * @param array<string,mixed> $more       Settings.
	 */
	protected function field( int $collection, string $title, string $type, array $more = array() ): int {
		$field = Abilities::dispatch(
			'POST',
			'/cortext/v1/collections/' . $collection . '/fields',
			array(
				'title' => $title,
				'type'  => $type,
			) + $more
		);
		$this->assertIsArray( $field );
		( new Document() )->register_field_meta();
		return (int) $field['id'];
	}

	/**
	 * Saves something of a document the way the app does.
	 *
	 * @param int                 $id   Document ID.
	 * @param array<string,mixed> $meta Meta.
	 */
	protected function save( int $id, array $meta ): void {
		$saved = Abilities::dispatch( 'POST', '/wp/v2/crtxt_documents/' . $id, array( 'meta' => $meta ) );
		$this->assertIsArray( $saved, is_wp_error( $saved ) ? $saved->get_error_message() : '' );
		Folder::flush();
	}

	/**
	 * A row of a collection.
	 *
	 * @param int    $collection Collection ID.
	 * @param string $title      Title.
	 */
	protected function row( int $collection, string $title ): int {
		$row = Abilities::dispatch(
			'POST',
			'/wp/v2/crtxt_documents',
			array(
				'title'         => $title,
				'status'        => 'private',
				'cortext_trait' => $collection,
				'content'       => self::paragraph( 'Text.' ),
			)
		);
		$this->assertIsArray( $row );
		return (int) $row['id'];
	}

	/**
	 * Where the other computer has its uploads.
	 *
	 * @param array<string,mixed> $dir Uploads folder.
	 * @return array<string,mixed>
	 */
	public static function there( array $dir ): array {
		$dir['baseurl'] = self::THERE . '/wp-content/uploads';
		$dir['url']     = $dir['baseurl'] . $dir['subdir'];
		return $dir;
	}

	/** Leaves only the folder, and opens it as someone else, somewhere else. */
	protected function move(): void {
		Folder::stop();
		foreach ( array( Document::POST_TYPE, Field::POST_TYPE, Template::POST_TYPE, 'attachment' ) as $type ) {
			foreach ( get_posts(
				array(
					'post_type'   => $type,
					'post_status' => array( 'any', 'trash', 'auto-draft' ),
					'numberposts' => -1,
					'fields'      => 'ids',
				)
			) as $id ) {
				wp_delete_post( $id, true );
			}
		}
		$this->assertSame( 0, $this->count_images() );
		foreach ( glob( $this->root . '/attachments/*' ) as $file ) {
			// They got there a while ago.
			touch( $file, time() - 60 );
		}
		$maria = $this->user( 'maria' );
		wp_set_current_user( $maria );
		add_filter( 'upload_dir', array( self::class, 'there' ) );
		Folder::choose( $this->root, $maria );
		( new FolderSync() )->start( true );
		Folder::flush();
	}

	protected function id( string $title ): int {
		return (int) get_posts(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'any',
				'title'       => $title,
				'fields'      => 'ids',
			)
		)[0];
	}

	/**
	 * A block with the files it names, and their IDs (`{tram.png:id}`).
	 *
	 * @param string $block Block.
	 */
	protected function fill( string $block ): string {
		preg_match_all( '/\{([\w-]+\.\w+)(?::id)?\}/', $block, $names );
		foreach ( array_unique( $names[1] ) as $name ) {
			$id    = 'flag.png' === $name ? $this->image( $name, 30, 20 ) : $this->upload( $name );
			$block = str_replace( array( '{' . $name . ':id}', '{' . $name . '}' ), array( (string) $id, (string) wp_get_attachment_url( $id ) ), $block );
		}
		return $block;
	}
}
