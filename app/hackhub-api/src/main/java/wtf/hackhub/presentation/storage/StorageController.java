package wtf.hackhub.presentation.storage;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.springframework.http.MediaType;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import wtf.hackhub.application.storage.StoragePort;
import wtf.hackhub.application.storage.UploadFileUseCase;
import wtf.hackhub.infrastructure.config.AppProperties;
import wtf.hackhub.infrastructure.security.StorageSecurityService;

import java.util.Map;
import java.util.Set;

/**
 * 文件上传和限时下载链接的 HTTP 入口，BD 提名的照片和附件复用该入口。
 */
@Tag(name = "Storage", description = "File upload and download via MinIO")
@RestController
@RequestMapping("/api/v1/storage")
public class StorageController {

	private static final Set<String> VALID_BUCKETS = Set.of("hackhub-avatars", "hackhub-team-files",
			"hackhub-hackathon-assets", "hackhub-project-attachments", "hackhub-team-avatars");

	private final UploadFileUseCase uploadFileUseCase;
	private final StoragePort storagePort;
	private final AppProperties properties;
	private final StorageSecurityService security;

	public StorageController(UploadFileUseCase uploadFileUseCase, StoragePort storagePort, AppProperties properties,
			StorageSecurityService security) {
		this.uploadFileUseCase = uploadFileUseCase;
		this.storagePort = storagePort;
		this.properties = properties;
		this.security = security;
	}

	/**
	 * 校验当前账号对对象目录的上传权限，保存文件并返回存储引用。
	 *
	 * @param bucketKey 逻辑存储桶名称或已配置的物理桶名
	 * @param file 从表单上传的文件
	 * @param prefix 保存文件的对象键目录
	 * @param authentication 当前请求的认证信息
	 * @return 包含对象键及访问地址的上传结果
	 */
	@Operation(summary = "Upload a file to a storage bucket")
	@ApiResponses({@ApiResponse(responseCode = "200", description = "File uploaded"),
			@ApiResponse(responseCode = "400", description = "Unknown bucket or missing file"),
			@ApiResponse(responseCode = "401", description = "Not authenticated")})
	@PostMapping(value = "/upload/{bucketKey}", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
	public UploadResponse upload(@PathVariable String bucketKey, @RequestParam("file") MultipartFile file,
			@RequestParam("prefix") String prefix, Authentication authentication) {

		security.requireAccess(logicalBucket(bucketKey), prefix, true, authentication);
		String bucket = resolveBucket(bucketKey);
		UploadFileUseCase.Result result = uploadFileUseCase.execute(file, bucket, prefix);
		return new UploadResponse(result.key(), result.url());
	}

	/**
	 * 校验账号对指定对象的读取权限，并生成限时访问地址。
	 *
	 * @param bucketKey 逻辑存储桶名称或已配置的物理桶名
	 * @param key 要读取的对象存储键
	 * @param expirySeconds 下载链接有效期，单位为秒
	 * @param authentication 当前请求的认证信息
	 * @return 包含 url 字段的响应
	 */
	@Operation(summary = "Get a presigned download URL for a stored file")
	@ApiResponses({@ApiResponse(responseCode = "200", description = "URL generated"),
			@ApiResponse(responseCode = "400", description = "Unknown bucket"),
			@ApiResponse(responseCode = "401", description = "Not authenticated")})
	@GetMapping("/url/{bucketKey}")
	public Map<String, String> presignedUrl(@PathVariable String bucketKey, @RequestParam String key,
			@RequestParam(defaultValue = "3600") int expirySeconds, Authentication authentication) {
		security.requireAccess(logicalBucket(bucketKey), key, false, authentication);
		String bucket = resolveBucket(bucketKey);
		String url = storagePort.presignedDownloadUrl(bucket, key, expirySeconds);
		return Map.of("url", url);
	}

	/**
	 * 将前端桶名、物理桶名或配置别名转换为统一的权限标识。
	 *
	 * @param bucketKey 逻辑存储桶名称或已配置的物理桶名
	 * @return 授权校验用的逻辑桶名
	 */
	private String logicalBucket(String bucketKey) {
		// Both aliases and configured physical bucket names share the same policy.
		for (String name : VALID_BUCKETS) {
			String alias = name.substring("hackhub-".length());
			String configured = properties.minio().buckets() == null
					? name
					: properties.minio().buckets().getOrDefault(alias, name);
			if (bucketKey.equals(alias) || bucketKey.equals(name) || bucketKey.equals(configured))
				return alias;
		}
		throw new InvalidBucketException(bucketKey);
	}

	/**
	 * 按配置解析底层存储服务中的实际桶名。
	 *
	 * @param bucketKey 逻辑存储桶名称或已配置的物理桶名
	 * @return 用于读写文件的物理桶名
	 */
	private String resolveBucket(String bucketKey) {
		String alias = logicalBucket(bucketKey);
		Map<String, String> configured = properties.minio().buckets();
		return configured == null ? "hackhub-" + alias : configured.getOrDefault(alias, "hackhub-" + alias);
	}

	/**
	 * 文件上传成功后供提名表单保存的对象引用。
	 *
	 * @param key 文件在桶中的唯一对象键
	 * @param url 文件访问地址
	 */
	public record UploadResponse(String key, String url) {
	}

	public static class InvalidBucketException extends RuntimeException {
		public InvalidBucketException(String bucket) {
			super("Unknown storage bucket: " + bucket);
		}
	}
}
