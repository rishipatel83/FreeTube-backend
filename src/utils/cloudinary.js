import { v2 as cloudinary} from "cloudinary";
import fs from "fs";

// cloudinary.config({ 
//     cloud_name: process.env.CLOUDINARY_CLOUD_NAME, 
//     api_key: process.env.CLOUDINARY_API_KEY, 
//     api_secret: process.env.CLOUDINARY_API_SECRET 
// });

//! new syntax trying if not working do uncomment above

cloudinary.config({
    secure:true
});

console.log(cloudinary.config());

const extractPublicId = (fileUrl) => {
    if (!fileUrl) return null
    const parts = fileUrl.split("/upload/")
    if (parts.length < 2) return null

    // Strip optional version prefix (e.g., "v1712345678/") and file extension
    const pathWithoutVersion = parts[1].replace(/^v\d+\//, "")
    return pathWithoutVersion.replace(/\.[^/.]+$/, "")
}

const deleteFromCloudinary = async (fileUrl, resourceType = "image") => {
    try {
        const publicId = extractPublicId(fileUrl)
        if(!publicId) return null

        const response = await cloudinary.uploader.destroy(publicId, {
            resource_type: resourceType
        })

        return response;
    } catch (error) {
        console.error("Failed to delete from Cloudinary", error)
        return null
    }
}

const uploadCloudinary = async (localFilePath) => {
    try {
        if(!localFilePath) return null

        //* upload file on cloudinary
        const response = await cloudinary.uploader.upload(localFilePath, {
            resource_type: "auto"
        })
        
        //* file has been uploaded successfully 
        // console.log("file has been uploaded on cloudinary", response.url)
        fs.unlinkSync(localFilePath)

        //* print the whole response we are getting from cloudinary
        // console.log("response from cloudinary", response)
        return response;
    } 
    catch (error) {
        fs.unlinkSync(localFilePath)
        return null
    }
}

export { uploadCloudinary, deleteFromCloudinary }