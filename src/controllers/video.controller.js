import mongoose, {isValidObjectId} from "mongoose"
import {Video} from "../models/video.model.js"
import {User} from "../models/user.model.js"
import { Like } from "../models/like.model.js"
import {ApiError} from "../utils/ApiError.js"
import {ApiResponse} from "../utils/ApiResponse.js"
import {asyncHandler} from "../utils/asyncHandler.js"
import {deleteFromCloudinary, uploadCloudinary} from "../utils/cloudinary.js"


const getAllVideos = asyncHandler(async (req, res) => {
    const { 
        page = 1, 
        limit = 10, 
        query, 
        sortBy = "createdAt", 
        sortType = "desc", 
        userId 
    } = req.query

    //TODO: get all videos based on query, sort, pagination

    const pipeline = []

    // Only pushing published video in public feed
    pipeline.push({
        $match:{
            isPublished: true
        }
    })

    // Search filter on title and description case-insensitive
    if(query?.trim()){
        pipeline.push({
            $match:{
                $or:[
                    { title: {$regex: query.trim(), $options: "i"}},
                    { description: { $regex: query.trim(), $options: "i"}}
                ]
            }
        })
    }

    // Filter by Channel owner if userId is provided
    if(userId){
        if(!isValidObjectId(userId)){
            throw new ApiError(400, "Invalid user ID")
        }

        pipeline.push({
            $match:{
                owner: new mongoose.Types.ObjectId(userId)
            }
        })
    }

    // Sort (whitelist allowed fields so clients can't sort on arbitrary fields)
    const allowedSortFields = ["createdAt", "views", "duration"]
    const sortField = allowedSortFields.includes(sortBy) ? sortBy : "createdAt"
    const sortOrder = sortType === "asc" ? 1 : -1

    pipeline.push({
        $sort:{
            [sortField]: sortOrder      // here [] used for passing it as a key
        }
    })

    // Attach basic channel info for video cards
    pipeline.push(
        {
            $lookup:{
                from: "users",
                localField: "owner",
                foreignField: "_id",
                as: "owner",
                pipeline: [
                    {
                        $project:{
                            username: 1,
                            fullName: 1,
                            avatar: 1
                        }
                    }
                ]
            }
        },
        {
            $addFields:{
                owner:{ $first: "$owner" }
            }
        }
    )

    // Do NOT await this — aggregatePaginate expects the Aggregate object, not a resolved array
    const videoAggregate = Video.aggregate(pipeline)

    const options = {
        page: Math.max(1, parseInt(page, 10) || 1),
        limit: Math.min(50, Math.max(1, parseInt(limit, 10) || 10) )
    }

    const videos = await Video.aggregatePaginate(videoAggregate, options)

    return res
        .status(200)
        .json(new ApiResponse(200, videos, "Videos fetched successfully"))
    
})

const publishAVideo = asyncHandler(async (req, res) => {
    const { title, description} = req.body
    // TODO: get video, upload to cloudinary, create video
    // get the user id whom which you are uploading video means the channel
    // validation - not empty
    // get the videoLocalPath 
    // upload to cloudinary 
    // Video.create - (create the video)
    // send the response

    if([title, description].some((field)=> !field || field.trim==="")){
        throw new ApiError(400, "Title description are required")
    }

    const videoFileLocalPath = req.files?.videoFile?.[0]?.path
    const thumbnailLocalPath = req.files?.thumbnail?.[0]?.path

    if(!videoFileLocalPath){
        throw new ApiError(400, "Video file is required")
    }
    if(!thumbnailLocalPath){
        throw new ApiError(400, "Thumbnail is required")
    }

    const videoFile = await uploadCloudinary(videoFileLocalPath)
    const thumbnail = await uploadCloudinary(thumbnailLocalPath)

    if(!videoFile){
        throw new ApiError(500, "Failed to upload video file to Cloudinary")
    }
    if(!thumbnail){
        throw new ApiError(500, "Failed to upload thumbnail to Cloudinary")
    }

    const video = await Video.create({
        title: title.trim(),
        description: description.trim(),
        videoFile: videoFile.secure_url || videoFile.url,
        thumbnail: thumbnail.secure_url || thumbnail.url,
        duration: videoFile.duration,
        owner: req.user?._id,
        idPublished: true
    })

    if(!video){
        throw new ApiError(500, "Something went wrong while publishing the Video")
    }

    return res
        .status(201)
        .json(
            new ApiResponse(
                201,
                video,
                "Video published successfully"
            )
        )
})

const getVideoById = asyncHandler(async (req, res) => {
    const { videoId } = req.params
    //TODO: get video by id
    if(!isValidObjectId(videoId)){
        throw new ApiError(400, "Invalid video ID")
    }

    const video = await Video.aggregate([
        {
            $match:{
                _id: new mongoose.Types.ObjectId(videoId)
            }
        },
        {
            $lookup:{
                from: "likes",
                localField: "_id",
                foreignField: "video",
                as: "likes"
            }
        },
        {
            $lookup:{
                from: "users",
                localField: "owner",
                foreignField: "_id",
                as: "owner",
                pipeline:[
                    {
                        $lookup:{
                            from: "subscriptions",
                            localField: "_id",
                            foreignField: "channel",
                            as: "subscribers"
                        }
                    },
                    {
                        $addFields:{
                            subscribersCount: { $size: "$subscribers" },
                            isSubscribed: {
                                $cond:{
                                    if: { $in: [req.user?._id, "$subscribers.subscriber"]},
                                    then: true,
                                    else: false
                                }
                            }
                        }
                    },
                    {
                        $project:{
                            username: 1,
                            avatar: 1,
                            subscribersCount: 1,
                            isSubscribed: 1
                        }
                    }
                ]
            }
        },
        {
            $addFields: {
                likesCount: { $size: "$likes" },
                owner: {$first: "$owner"},
                isLiked:{
                    $cond: {
                        if: {$in: [req.user?._id, "$likes.likedBy"]},
                        then: true,
                        else: false
                    }
                }

            }
        },
        {
            $project:{
                videoFile: 1,
                thumbnail: 1,
                title: 1,
                description: 1,
                views: 1,
                createdAt: 1,
                duration: 1,
                isPublished: 1,
                owner: 1,
                likesCount: 1,
                isLiked: 1
            }
        }
    ])
    
    if(!video?.length){
        throw new ApiError(404, "Video not found")
    }

    // Increment views and add to user's watchHistory
    await Video.findByIdAndUpdate(videoId, {
        $inc: { views: 1 }
    })

    await User.findByIdAndUpdate(req.user?._id, {
        $addToSet:  { watchHistory: videoId }
    })

    return res
        .status(200)
        .json(new ApiResponse(200, video[0], "Video fetched successfully"))
})

const updateVideo = asyncHandler(async (req, res) => {
    const { videoId } = req.params
    //TODO: update video details like title, description, thumbnail

    const {title, description} = req.body
    const thumbnailLocalPath = req.file?.path

    if(!isValidObjectId(videoId)){
        throw new ApiError(400, "Invalid video ID")
    }

    if(!title?.trim() && !description?.trim() && !thumbnailLocalPath){
        throw new ApiError(400, "At least one field (title, description, or thumbnail) is required to update")
    }

    const video = await Video.findById(videoId)

    if(!video){
        throw new ApiError(404, "Video not Found")
    }

    if(video.owner.toString() !== req.user?._id.toString()){
        throw new ApiError(403, "You are not authorized to update this video")
    }

    const updateFields = {}
    if(title?.trim())   updateFields.title = title.trim()
    if(description?.trim()) updateFields.description = description.trim()

    let oldThumbnailUrl = null

    if(thumbnailLocalPath){
        const uploadedThumbnail = await uploadCloudinary(thumbnailLocalPath)

        if(!uploadedThumbnail){
            throw new ApiError(500, "Failed to upload new thumbnail to Cloudinary")
        }

        oldThumbnailUrl = video.thumbnail

        updateFields.thumbnail = uploadedThumbnail.secure_url || uploadedThumbnail.url
    }

    const updatedVideo = await Video.findByIdAndUpdate(
        videoId,
        { $set: updateFields },
        { new: true }
    )

    if(!updatedVideo){
        throw new ApiError(500, "Failed to upload video details")
    }

    if(oldThumbnailUrl){
        await deleteFromCloudinary(oldThumbnailUrl, "image")
    }

    return res
        .status(200)
        .json(
            new ApiResponse(
                200,
                updatedVideo,
                "Video updated Successfully"
            )
        )
})

const deleteVideo = asyncHandler(async (req, res) => {
    const { videoId } = req.params
    //TODO: delete video

    if(!isValidObjectId(videoId)){
        throw new ApiError(400, "Invalid video ID")
    }
    
    const video = await Video.findById(videoId)

    if(!video){
        throw new ApiError(404, "Video not Found")
    }

    if(video.owner.toString() !== req.user?._id.toString()){
        throw new ApiError(403, "You are not authorized to delete this video")
    }

    const deletedVideo = await Video.findByIdAndDelete(videoId)

    if(!deletedVideo){
        throw new ApiError(500, "Failed to delete video")
    }

    // Delete both assets from Cloudinary in parallel
    await Promise.all([
        deleteFromCloudinary(video.videoFile, "video"),
        deleteFromCloudinary(video.thumbnail, "image")
    ])

    // Note: Once you build Like and Comment models, also clean up orphaned docs here:
    await Like.deleteMany({ video: videoId })
    await Comment.deleteMany({ video: videoId })

    return res
        .status(200)
        .json(
            new ApiResponse(
                200, { videoId }, "Video deleted successfully"
            )
        )
})

const togglePublishStatus = asyncHandler(async (req, res) => {
    const { videoId } = req.params

    if(!isValidObjectId(videoId)){
        throw new ApiError(400, "Invalid video ID")
    }

    const video = await Video.findById(videoId)

    if(!video){
        throw new ApiError(404, "Video not found")
    }

    if(video.owner.toString() !== req.user?._id.toString()){
        throw new ApiError(403, "You are not authorized to toggle publish status for this video")
    }

    const updatedVideo = await Video.findByIdAndUpdate(
        videoId,
        {
            $set:{
                isPublished: !video.isPublished
            }
        },
        { new: true}
    )

    if(!updatedVideo){
        throw new ApiError(500, "Failed to toggle publish status")
    }

    return res
        .status(200)
        .json(
            new ApiResponse(
                200,
                { isPublished: updateVideo.isPublished },
                "Video publish status toggled successfully"
            )
        )
})

export {
    getAllVideos,
    publishAVideo,
    getVideoById,
    updateVideo,
    deleteVideo,
    togglePublishStatus
}