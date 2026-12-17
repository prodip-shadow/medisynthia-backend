import mongoose from "mongoose";
import { Comment } from "../models/commentModel.js"; 
import { Products } from "../models/productModel.js";

// Helper to recalculate average rating & review count for a product
const recalculateProductRating = async (productId) => {
  try {
    const stats = await Comment.aggregate([
      { $match: { productId: new Products.base.Types.ObjectId(productId.toString()), isDeleted: false, isApproved: true } },
      {
        $group: {
          _id: "$productId",
          totalReviews: { $sum: 1 },
          avgRating: { $avg: "$rating" }
        }
      }
    ]);

    if (stats.length > 0) {
      await Products.findByIdAndUpdate(productId, {
        totalReviews: stats[0].totalReviews,
        averageRating: parseFloat(stats[0].avgRating.toFixed(1))
      });
    } else {
      await Products.findByIdAndUpdate(productId, {
        totalReviews: 0,
        averageRating: 0
      });
    }
  } catch (err) {
    console.error("Error recalculating product rating:", err);
  }
};

export const createComment = async (req, res) => {
  try {
    const { productId, content, rating } = req.body;
    const userId = req.user._id;

    if (!productId || !content || !rating) {
      return res.status(400).json({
        success: false,
        message: "All fields are required",
      });
    }

    // check rating range
    if (rating < 1 || rating > 5) {
      return res.status(400).json({
        success: false,
        message: "Rating must be between 1 and 5",
      });
    }

    // Resolve productId if a slug was provided
    let resolvedProductId = productId;
    if (!mongoose.Types.ObjectId.isValid(productId)) {
      const foundProd = await Products.findOne({ slug: productId });
      if (foundProd) {
        resolvedProductId = foundProd._id;
      }
    }

    // prevent duplicate active comment
    const alreadyCommented = await Comment.findOne({ 
      userId, 
      productId: resolvedProductId,
      isDeleted: false 
    });

    if (alreadyCommented) {
      return res.status(409).json({
        success: false,
        message: "You have already reviewed this product",
      });
    }

    const comment = await Comment.create({
      userId,
      productId: resolvedProductId,
      content,
      rating,
    });

    await recalculateProductRating(resolvedProductId);

    res.status(201).json({
      success: true,
      message: "Comment added successfully",
      data: comment,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Failed to create comment",
      error: error.message,
    });
  }
};




export const getCommentsByProduct = async (req, res) => {
  try {
    const { productId } = req.params;

    // Resolve productId if a slug was passed
    let targetId = productId;
    if (!mongoose.Types.ObjectId.isValid(productId)) {
      const foundProd = await Products.findOne({ slug: productId });
      if (foundProd) {
        targetId = foundProd._id;
      }
    }

    const comments = await Comment.find({
      productId: targetId,
      isDeleted: false,
      isApproved: true,
    })
      .populate("userId", "username email photoURL")
      .sort({ createdAt: -1 });

    res.status(200).json({
      success: true,
      count: comments.length,
      data: comments,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Failed to fetch comments",
      error: error.message,
    });
  }
};

export const getCommentsByProductAdmin = async (req, res) => {
  try {
    const { productId } = req.params;

    const comments = await Comment.find({
      productId,
      isDeleted: false,
    })
      .populate("userId", "username email")
      .populate("adminReply.repliedBy", "username email")
      .sort({ createdAt: -1 });

    res.status(200).json({
      success: true,
      count: comments.length,
      data: comments,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Failed to fetch comments",
      error: error.message,
    });
  }
};

export const updateComment = async (req, res) => {
  try {
    const { id } = req.params;
    const { content, rating } = req.body;
    const userId = req.user?._id;
    const userRole = req.user?.role;
    const isAdminMod = ['admin', 'super_admin'].includes(userRole) || Boolean(req.admin);

    if (rating !== undefined) {
      const numericRating = Number(rating);
      if (!Number.isFinite(numericRating) || numericRating < 1 || numericRating > 5) {
        return res.status(400).json({
          success: false,
          message: "Rating must be a number between 1 and 5",
        });
      }
    }

    const comment = isAdminMod
      ? await Comment.findById(id)
      : await Comment.findOne({ _id: id, userId });

    if (!comment) {
      return res.status(404).json({
        success: false,
        message: "Comment not found or unauthorized",
      });
    }

    if (content) comment.content = content;
    if (rating !== undefined) comment.rating = Number(rating);

    await comment.save();
    await recalculateProductRating(comment.productId);

    res.status(200).json({
      success: true,
      message: "Comment updated successfully",
      data: comment,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Failed to update comment",
      error: error.message,
    });
  }
};


export const deleteComment = async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user?._id;
    const userRole = req.user?.role; // user, admin, or super_admin
    const isAdminMod = ['admin', 'super_admin'].includes(userRole) || Boolean(req.admin);

    let comment;
    
    // If admin/super_admin, can delete any comment. If user, can only delete own comments
    if (isAdminMod) {
      comment = await Comment.findById(id);
    } else {
      comment = await Comment.findOne({ _id: id, userId });
    }

    if (!comment) {
      return res.status(404).json({
        success: false,
        message: "Comment not found or unauthorized",
      });
    }

    comment.isDeleted = true;
    await comment.save();
    await recalculateProductRating(comment.productId);

    res.status(200).json({
      success: true,
      message: "Comment deleted successfully",
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Failed to delete comment",
      error: error.message,
    });
  }
};

export const replyToComment = async (req, res) => {
  try {
    const { commentId } = req.params;
    const { content } = req.body;
    const adminId = req.user?._id;

    if (!content || !content.trim()) {
      return res.status(400).json({
        success: false,
        message: "Reply content is required",
      });
    }

    if (content.length > 500) {
      return res.status(400).json({
        success: false,
        message: "Reply must be 500 characters or less",
      });
    }

    const comment = await Comment.findOne({ _id: commentId, isDeleted: false });

    if (!comment) {
      return res.status(404).json({
        success: false,
        message: "Comment not found",
      });
    }

    comment.adminReply = {
      content: content.trim(),
      repliedBy: adminId,
      repliedAt: new Date(),
    };

    await comment.save();

    res.status(200).json({
      success: true,
      message: "Reply added successfully",
      data: comment,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Failed to add reply",
      error: error.message,
    });
  }
};

export const toggleApproveComment = async (req, res) => {
  try {
    const { commentId } = req.params;
    const comment = await Comment.findById(commentId);
    if (!comment) {
      return res.status(404).json({ success: false, message: "Comment not found" });
    }

    comment.isApproved = !comment.isApproved;
    await comment.save();
    await recalculateProductRating(comment.productId);

    res.status(200).json({
      success: true,
      message: `Comment approval set to ${comment.isApproved}`,
      data: comment,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: "Error approving comment", error: error.message });
  }
};
