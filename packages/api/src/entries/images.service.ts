import { BadRequestException, Injectable, NotFoundException, UnsupportedMediaTypeException } from '@nestjs/common';
import * as fs from 'fs/promises';
import * as path from 'path';
import { IMAGE_RULE, isAssetName, type ImageDto } from '@work-diary/shared';
import { readAsset, saveAsset } from './asset-files';
import { EntriesService } from './entries.service';
import { kebabName } from './file-names';
import { imageTypeOf, type ImageType } from './image-type';

/** File names Windows keeps for devices, whatever their extension. */
const DEVICE_NAME = /^(con|prn|aux|nul|com\d|lpt\d)$/;

export interface StoredImage {
  content: Buffer;
  contentType: string;
}

/** The kebab form of an image's own name, with an extension that suits its content. */
function fileNameFor(original: string, type: ImageType): { stem: string; extension: string } {
  const { name, ext } = path.posix.parse(original);
  const written = ext.slice(1).toLowerCase();
  const stem = kebabName(name) || 'image';
  return {
    stem: DEVICE_NAME.test(stem) ? `${stem}-image` : stem,
    extension: type.extensions.includes(written) ? written : type.extensions[0],
  };
}

/** The images of documents: each in the `assets` folder beside the document that links it. */
@Injectable()
export class ImagesService {
  constructor(private readonly entries: EntriesService) {}

  /** Saves an image for the document, under a name made from the one it had. */
  async add(slug: string, original: unknown, content: unknown): Promise<ImageDto> {
    if (typeof original !== 'string' || original === '' || /[/\\\0]/.test(original)) {
      throw new BadRequestException('"name" must be a file name');
    }
    const folder = await this.entries.assetsFolderForWriting(slug);
    // Not a Buffer where the request had no body.
    const type = Buffer.isBuffer(content) ? imageTypeOf(content) : undefined;
    if (!Buffer.isBuffer(content) || !type) {
      throw new UnsupportedMediaTypeException(IMAGE_RULE);
    }

    const { stem, extension } = fileNameFor(original, type);
    return { name: await saveAsset(folder, stem, `.${extension}`, content) };
  }

  /** An image of the document's folder. Anything there that is not an image is not given out. */
  async read(slug: string, name: string): Promise<StoredImage> {
    const missing = new NotFoundException(`No image "${name}"`);
    if (!isAssetName(name)) throw missing;
    const folder = await this.entries.assetsFolderOf(slug);
    const content = await readAsset(folder, name);
    if (!content) throw missing;
    const type = imageTypeOf(content);
    if (!type) throw missing;
    return { content, contentType: type.contentType };
  }
}
